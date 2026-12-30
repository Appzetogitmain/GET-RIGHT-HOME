import mongoose from 'mongoose';
import Property from '../models/Property.js';
import Project from '../models/Project.js';
import RoomType from '../models/RoomType.js';
import PropertyCategory from '../models/PropertyCategory.js';
import PropertyDocument from '../models/PropertyDocument.js';
import BuilderProjectDetails from '../models/BuilderProjectDetails.js';
import Partner from '../models/Partner.js';
import { PROPERTY_DOCUMENTS } from '../config/propertyDocumentRules.js';
import emailService from '../services/emailService.js';
import User from '../models/User.js';
import Admin from '../models/Admin.js';
import Booking from '../models/Booking.js';
import Enquiry from '../models/Enquiry.js';
import { mapBuilderProjectFields, generateUniqueSlug } from '../utils/builderProjectMapper.js';
import { escapeRegex, safeRegex } from '../utils/escapeRegex.js';
import { getListingEligibility, isFreeAccessActive } from '../utils/listingEligibility.js';
import { safeRecordSubscriptionLead } from '../utils/subscriptionLead.js';
import { rankSuggestions, titleCaseCity, displayPropertyType, displayAvailability, displayBhk } from '../utils/searchSuggestions.js';
import { buildZeroResultAlternatives } from '../utils/zeroResultRecovery.js';
import {
  extractBhkIntents,
  parseBhkValues,
  buildBhkMatch,
  buildBhkScore,
  bhkCombinedRegex,
  collectListingBhks,
  resolveTerm,
  termRegexes,
  looseSource
} from '../utils/searchQueryNormalizer.js';
import { recordSearch, recordSearchOutcome, getSearchAnalytics } from '../services/searchAnalyticsService.js';
import { getIO } from '../sockets.js';

/**
 * Promotes the 15-step builder wizard's dynamicData onto queryable Property
 * fields (unit pricing, construction status, SEO, documents, ...) and assigns
 * a unique SEO slug. Mutates `doc` in place; caller is responsible for saving.
 */
const applyBuilderProjectFields = async (doc, dynamicData) => {
  if (!dynamicData) return;

  const mapped = mapBuilderProjectFields(dynamicData);
  Object.entries(mapped).forEach(([key, value]) => {
    doc[key] = value;
  });

  const desiredSlug = typeof dynamicData.get === 'function'
    ? dynamicData.get('seoSlug')
    : dynamicData.seoSlug;

  // Keep an existing slug stable so published URLs don't break on edit
  if (!doc.slug || desiredSlug) {
    const slug = await generateUniqueSlug(
      Property,
      desiredSlug,
      [doc.propertyName, doc.address?.area, doc.address?.city],
      doc._id
    );
    if (slug) doc.slug = slug;
  }
};

const notifyAdminOfNewProperty = async (property, submitter) => {
  try {
    const admin = await Admin.findOne({ role: { $in: ['admin', 'superadmin'] } });
    if (admin && admin.email) {
      await emailService.sendAdminNewPropertyEmail(admin.email, property);
    }
  } catch (err) {
    console.warn('Could not notify admin about property:', err.message);
  }

  // Live "ding" for whoever's on the admin panel right now, on top of the
  // email above — every admin/superadmin session joins 'admin_room' (see
  // sockets.js), so this reaches all of them at once, not just one account.
  try {
    const io = getIO();
    if (io) {
      io.to('admin_room').emit('property_submitted', {
        propertyId: property._id,
        propertyName: property.propertyName,
        propertyType: property.propertyType,
        transactionType: property.transactionType,
        city: property.address?.city || '',
        submittedBy: submitter ? { name: submitter.name, role: submitter.role } : null,
        createdAt: property.createdAt || new Date().toISOString(),
      });
    }
  } catch (err) {
    console.warn('Could not emit property_submitted socket event:', err.message);
  }
};

export const getPublicBuilders = async (req, res) => {
  try {
    const { locality } = req.query;

    if (locality) {
      // Aggregate builders based on properties in this locality
      const regexLocality = safeRegex(locality, { exact: true });
      const sellerAggregation = await Property.aggregate([
        { $match: { 'address.area': regexLocality, status: 'Active', userId: { $exists: true } } },
        { $group: { _id: "$userId", propertyCount: { $sum: 1 } } },
        { $sort: { propertyCount: -1 } }
      ]);

      if (sellerAggregation.length > 0) {
        const sellerIds = sellerAggregation.map(s => s._id);
        const users = await User.find({ _id: { $in: sellerIds }, role: 'builder' }).select('name builderProfile profilePicture');

        let builders = users.map(u => {
          const agg = sellerAggregation.find(s => s._id.toString() === u._id.toString());
          return {
            _id: u._id,
            name: u.name,
            brandLogo: u.profilePicture,
            profile: u.builderProfile,
            cityProjects: agg ? agg.propertyCount : 0,
            totalProjects: agg ? agg.propertyCount : 0 // Adjust if needed
          };
        }).sort((a, b) => b.cityProjects - a.cityProjects);

        return res.json({ success: true, builders });
      }
    }

    const builders = await User.find({ role: 'builder' }).select('name builderProfile profilePicture').sort({ createdAt: -1 });
    const formattedBuilders = builders.map(b => ({
      _id: b._id,
      name: b.name,
      brandLogo: b.profilePicture,
      profile: b.builderProfile
    }));
    res.json({ success: true, builders: formattedBuilders });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error fetching builders' });
  }
};

export const syncBuilderProjectDetails = async (propertyId, dynamicData) => {
  if (!dynamicData) return;

  const getVal = (key) => {
    if (typeof dynamicData.get === 'function') return dynamicData.get(key);
    return dynamicData[key];
  };

  const possessionStatus = getVal('bpd_possessionStatus') || getVal('possessionStatus');
  const possessionYear = getVal('bpd_possessionYear') || getVal('possessionYear');
  const constructionQuality = getVal('bpd_constructionQuality') || getVal('constructionQuality');
  const aiSummary = getVal('bpd_aiSummary') || getVal('aiSummary');
  const currentPricePerSqft = getVal('bpd_currentPricePerSqft') || getVal('currentPricePerSqft');
  const appreciationLast3Years = getVal('bpd_appreciationLast3Years') || getVal('appreciationLast3Years');

  const parseNum = (val) => {
    if (val === undefined || val === null || val === '') return undefined;
    const num = Number(val);
    return isNaN(num) ? undefined : num;
  };

  const parsedPossessionYear = parseNum(possessionYear);
  const parsedConstructionQuality = parseNum(constructionQuality);
  const parsedCurrentPricePerSqft = parseNum(currentPricePerSqft);
  const parsedAppreciationLast3Years = parseNum(appreciationLast3Years);

  if (possessionStatus || parsedPossessionYear || parsedConstructionQuality || aiSummary || parsedCurrentPricePerSqft || parsedAppreciationLast3Years) {
    const details = {
      propertyId,
      possessionStatus: possessionStatus || undefined,
      possessionYear: parsedPossessionYear,
      ratings: {
        constructionQuality: parsedConstructionQuality,
        aiSummary: aiSummary || undefined
      },
      priceHistory: {
        currentPricePerSqft: parsedCurrentPricePerSqft,
        appreciationLast3Years: parsedAppreciationLast3Years
      }
    };
    await BuilderProjectDetails.findOneAndUpdate(
      { propertyId },
      details,
      { upsert: true, new: true }
    );
  } else {
    await BuilderProjectDetails.deleteOne({ propertyId });
  }
};

export const createProperty = async (req, res) => {
  try {
    const isPartner = req.user.role === 'partner';
    const isUser = ['user', 'owner', 'broker', 'builder'].includes(req.user.role);
    const isAdmin = ['admin', 'superadmin'].includes(req.user.role);

    let partner = null;
    let uDoc = null;

    if (isPartner) {
      partner = await Partner.findById(req.user._id).populate('subscription.planId');
      if (!partner) return res.status(404).json({ message: 'Partner not found' });
    } else if (['owner', 'broker', 'builder'].includes(req.user.role)) {
      uDoc = await User.findById(req.user._id).populate('subscription.planId');
      if (!uDoc) return res.status(404).json({ message: 'User not found' });
    }

    // Saving a draft is ALWAYS allowed — an expired trial must never cost the
    // lister the work they just filled in. Only going live is metered, so the
    // eligibility gate below is skipped entirely for drafts. Drafts also don't
    // count toward the slot total (see SLOT_CONSUMING_STATUS).
    const isDraftSave = req.body.status === 'draft';

    if (!isDraftSave) {
      const eligibility = await getListingEligibility(req.user);
      if (!eligibility.found) {
        return res.status(404).json({ message: 'Account not found' });
      }
      if (!eligibility.canSubmit) {
        // Blocked by the paywall → lead for admin (fire-and-forget, never blocks).
        safeRecordSubscriptionLead(req.user, eligibility, { propertyId: req.params?.id });
        return res.status(403).json({
          message: eligibility.message,
          trialExpired: eligibility.trialExpired,
          reason: eligibility.reason,
          title: eligibility.title,
          limitReached: eligibility.limitReached,
          currentCount: eligibility.currentCount,
          maxAllowed: eligibility.maxAllowed,
          isFreeTrialMode: eligibility.isFreeTrialMode,
          eligibility
        });
      }
    }

    const { propertyName, contactNumber, propertyType, propertyCategory, dynamicData, description, shortDescription, logo, coverImage, propertyImages, amenities, highlights, topAmenities, otherAmenities, address, location, nearbyPlaces, checkInTime, checkOutTime, cancellationPolicy, houseRules, documents, roomTypes, pgType, hostelType, hostLivesOnProperty, familyFriendly, resortType, activities, hotelCategory, starRating, dynamicCategory, pgDetails, rentDetails, plotDetails, buyDetails, status } = req.body;

    // Extract and fallback fields from dynamicData if root is empty
    const finalPropertyName = propertyName || (dynamicData && dynamicData.propertyName) || `${propertyCategory || 'Residential'} ${propertyType} for ${req.body.transactionType || 'Sell'}`;

    // Basic validation
    if (!finalPropertyName || !propertyType) return res.status(400).json({ message: 'Missing required fields: propertyName or propertyType' });

    const lowerType = propertyType.toLowerCase();
    const requiredDocs = PROPERTY_DOCUMENTS[lowerType] || [];

    const nearbyPlacesArray = Array.isArray(nearbyPlaces) && nearbyPlaces.length > 0
      ? nearbyPlaces
      : (dynamicData && Array.isArray(dynamicData.nearbyPlaces) ? dynamicData.nearbyPlaces : []);

    const finalAmenities = (amenities && amenities.length > 0) ? amenities : (dynamicData && Array.isArray(dynamicData.amenities) ? dynamicData.amenities : []);
    const finalHighlights = (highlights && highlights.length > 0) ? highlights : (dynamicData && Array.isArray(dynamicData.highlights) ? dynamicData.highlights : []);

    // Auto-split amenities into topAmenities (first 6) and otherAmenities (rest) if not explicitly provided
    let finalTopAmenities = (topAmenities && topAmenities.length > 0) ? topAmenities : (dynamicData && Array.isArray(dynamicData.topAmenities) ? dynamicData.topAmenities : []);
    let finalOtherAmenities = (otherAmenities && otherAmenities.length > 0) ? otherAmenities : (dynamicData && Array.isArray(dynamicData.otherAmenities) ? dynamicData.otherAmenities : []);
    if (finalTopAmenities.length === 0 && finalAmenities.length > 0) {
      finalTopAmenities = finalAmenities.slice(0, 6);
      finalOtherAmenities = finalAmenities.slice(6);
    }

    const propertyImagesArray = Array.isArray(propertyImages) && propertyImages.length > 0
      ? propertyImages
      : (dynamicData && Array.isArray(dynamicData.propertyImages) ? dynamicData.propertyImages : []);

    let finalLogo = logo || (dynamicData && dynamicData.logo) || '';
    if (!finalLogo && propertyImagesArray.length > 0) {
      finalLogo = propertyImagesArray[0];
    }

    const coverImageValue = coverImage || (dynamicData && dynamicData.coverImage) || (propertyImagesArray.length > 0 ? propertyImagesArray[0] : '');

    const addressValue = address || {
      city: (dynamicData && dynamicData.city) || '',
      locality: (dynamicData && dynamicData.locality) || '',
      state: (dynamicData && dynamicData.state) || '',
      fullAddress: (dynamicData && (dynamicData.fullAddress || `${dynamicData.locality || ''}, ${dynamicData.city || ''}`)) || ''
    };

    const finalDescription = description || (dynamicData && (dynamicData.description || dynamicData.detailsOfProperty)) || '';
    const finalShortDescription = shortDescription || (dynamicData && dynamicData.shortDescription) || '';

    const docsArray = Array.isArray(documents) ? documents : [];
    const dynamicCategoryId = dynamicCategory && mongoose.Types.ObjectId.isValid(dynamicCategory) ? new mongoose.Types.ObjectId(dynamicCategory) : undefined;

    let finalContactNumber = contactNumber || '';
    if (typeof finalContactNumber === 'string') finalContactNumber = finalContactNumber.trim();

    if (!finalContactNumber && dynamicData) {
      const keys = ['contactNumber', 'mobileNumber', 'phone', 'mobile', 'phoneNumber'];
      for (const k of keys) {
        if (dynamicData[k]) {
          finalContactNumber = String(dynamicData[k]).trim();
          break;
        }
      }
    }

    if (!finalContactNumber) {
      finalContactNumber = req.user?.phone || req.user?.phoneNumber || req.user?.mobile || '';
    }

    let locationValue = (location && location.coordinates && location.coordinates.length > 0) ? location : undefined;
    if (!locationValue && dynamicData && dynamicData.location) {
      locationValue = dynamicData.location;
    }
    if (!locationValue) {
      locationValue = { type: 'Point', coordinates: [0, 0] };
    }

    // The dynamicData shape-sniffing below (builderProjectDetails/builderName/towers)
    // is only trustworthy from a builder or an admin acting on a builder's behalf —
    // an owner/broker's dynamicData could coincidentally contain a custom field with
    // one of those exact names without their listing actually being a project.
    const isTrustedProjectSubmitter = req.user.role === 'builder' || isAdmin;

    const isProjectListing = Boolean(
      req.body.isProject ||
      req.user.role === 'builder' ||
      (propertyCategory || '').toLowerCase().includes('project') ||
      (propertyType || '').toLowerCase().includes('project') ||
      (isTrustedProjectSubmitter && dynamicData && (dynamicData.builderProjectDetails || dynamicData.builderName || (Array.isArray(dynamicData.towers) && dynamicData.towers.length > 0)))
    );

    const doc = new Property({
      propertyName: finalPropertyName,
      contactNumber: finalContactNumber,
      propertyType, // Save exactly as received (e.g. "Apartment")
      transactionType: req.body.transactionType,
      propertyCategory: propertyCategory || 'Residential',
      dynamicData: dynamicData || {},
      status: status || 'pending',
      description: finalDescription,
      shortDescription: finalShortDescription,

      userId: (isUser || isAdmin) ? req.user._id : null,
      isAddedByUser: isUser,
      isAddedByAdmin: isAdmin,
      isProject: isProjectListing,
      listingType: isProjectListing ? 'project' : 'property',
      address: addressValue,
      location: locationValue,
      nearbyPlaces: nearbyPlacesArray,
      amenities: finalAmenities,
      highlights: finalHighlights,
      topAmenities: finalTopAmenities,
      otherAmenities: finalOtherAmenities,
      logo: finalLogo,
      coverImage: coverImageValue,
      propertyImages: propertyImagesArray,
      checkInTime,
      checkOutTime,
      cancellationPolicy,
      houseRules,
      dynamicCategory: dynamicCategoryId,
      pgType: lowerType === 'pg' ? pgType : undefined,
      pgDetails: lowerType === 'pg' ? pgDetails : undefined,
      hostelType: lowerType === 'hostel' ? hostelType : undefined,
      hostLivesOnProperty: lowerType === 'homestay' ? hostLivesOnProperty : undefined,
      familyFriendly: lowerType === 'homestay' ? familyFriendly : undefined,
      resortType: lowerType === 'resort' ? resortType : undefined,
      activities: lowerType === 'resort' ? activities : undefined,
      hotelCategory: lowerType === 'hotel' ? hotelCategory : undefined,
      starRating: lowerType === 'hotel' ? starRating : undefined,
      rentDetails: lowerType === 'rent' ? rentDetails : undefined,
      plotDetails: lowerType === 'plot' ? plotDetails : undefined,
      buyDetails: lowerType === 'buy' ? buyDetails : undefined
    });

    await syncBuilderProjectDetails(doc._id, doc.dynamicData);
    await applyBuilderProjectFields(doc, dynamicData);
    await doc.save();

    // Inline RoomTypes if provided
    if (Array.isArray(roomTypes) && roomTypes.length > 0) {
      await RoomType.insertMany(
        roomTypes.map(rt => ({
          ...rt,
          propertyId: doc._id,
          isActive: true
        }))
      );
    }

    if (docsArray.length) {
      await PropertyDocument.findOneAndUpdate(
        { propertyId: doc._id },
        {
          propertyType: lowerType,
          documents: docsArray.map(d => ({
            type: d.type,
            name: d.name || d.type,
            fileUrl: d.fileUrl,
            isRequired: requiredDocs.includes(d.name || d.type),
          })),
          verificationStatus: 'pending'
        },
        { new: true, upsert: true }
      );
      // An explicit draft save must stay a draft — attaching documents or room
      // types shouldn't quietly submit it for review behind the user's back.
      if (!isDraftSave) doc.status = 'pending';
      doc.isLive = false;
      await doc.save();
    }

    if (!isDraftSave && Array.isArray(roomTypes) && roomTypes.length > 0 && doc.status === 'draft') {
      doc.status = 'pending';
      await doc.save();
    }

    if (doc.status === 'pending') {
      notifyAdminOfNewProperty(doc, req.user).catch(e => console.error(e));
    }

    // Drafts don't consume a listing slot, so they must not bump the counters
    // either — otherwise saving drafts would silently eat the plan allowance.
    if (isDraftSave) {
      return res.status(201).json({ success: true, property: doc });
    }

    if (isPartner && partner) {
      partner.subscription.propertiesAdded = (partner.subscription.propertiesAdded || 0) + 1;
      partner.totalListingsCount = (partner.totalListingsCount || 0) + 1;
      await partner.save();
    } else if (req.user && req.user._id) {
      const activeUser = uDoc || await User.findById(req.user._id);
      if (activeUser) {
        if (['owner', 'broker', 'builder'].includes(activeUser.role)) {
          if (!activeUser.subscription) {
            activeUser.subscription = {};
          }
          activeUser.subscription.propertiesAdded = (activeUser.subscription.propertiesAdded || 0) + 1;
        }
        activeUser.totalListingsCount = (activeUser.totalListingsCount || 0) + 1;
        await activeUser.save();
      }
    }

    res.status(201).json({ success: true, property: doc });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
};

export const updateProperty = async (req, res) => {
  try {
    const { id } = req.params;
    const payload = req.body;
    const property = await Property.findById(id);
    if (!property) return res.status(404).json({ message: 'Property not found' });

    if (String(property.userId) !== String(req.user._id) && req.user.role !== 'admin' && req.user.role !== 'superadmin') {
      return res.status(403).json({ message: 'Not allowed' });
    }

    const updatableFields = [
      'propertyName',
      'description',
      'shortDescription',
      'address',
      'location',
      'nearbyPlaces',
      'amenities',
      'highlights',
      'topAmenities',
      'otherAmenities',
      'logo',
      'coverImage',
      'propertyImages',
      'checkInTime',
      'checkOutTime',
      'cancellationPolicy',
      'houseRules',
      'dynamicCategory',
      'pgType',
      'pgDetails',
      'rentDetails',
      'plotDetails',
      'buyDetails',
      'hostLivesOnProperty',
      'familyFriendly',
      'resortType',
      'activities',
      'hotelCategory',
      'starRating',
      'contactNumber',
      'isLive',
      'dynamicData'
    ];

    updatableFields.forEach(field => {
      if (Object.prototype.hasOwnProperty.call(payload, field)) {
        property[field] = payload[field];
      }
    });

    // Sync root fields if dynamicData is updated
    if (Object.prototype.hasOwnProperty.call(payload, 'dynamicData') && payload.dynamicData) {
      const dd = payload.dynamicData;
      if (dd.propertyName) {
        property.propertyName = dd.propertyName;
      }
      if (dd.description || dd.detailsOfProperty) {
        property.description = dd.description || dd.detailsOfProperty;
      }
      if (dd.shortDescription) {
        property.shortDescription = dd.shortDescription;
      }
      if (dd.nearbyPlaces && Array.isArray(dd.nearbyPlaces)) {
        property.nearbyPlaces = dd.nearbyPlaces;
      }
      if (dd.amenities && Array.isArray(dd.amenities)) {
        property.amenities = dd.amenities;
        // Auto-split into topAmenities / otherAmenities if not explicitly provided
        if (!dd.topAmenities || !dd.topAmenities.length) {
          property.topAmenities = dd.amenities.slice(0, 6);
          property.otherAmenities = dd.amenities.slice(6);
        }
      }
      if (dd.highlights && Array.isArray(dd.highlights)) {
        property.highlights = dd.highlights;
      }
      if (dd.topAmenities && Array.isArray(dd.topAmenities)) {
        property.topAmenities = dd.topAmenities;
      }
      if (dd.otherAmenities && Array.isArray(dd.otherAmenities)) {
        property.otherAmenities = dd.otherAmenities;
      }
      if (dd.propertyImages && Array.isArray(dd.propertyImages) && dd.propertyImages.length > 0) {
        property.propertyImages = dd.propertyImages;
        if (!property.coverImage || dd.coverImage) {
          property.coverImage = dd.coverImage || dd.propertyImages[0];
        }
        if (!property.logo || dd.logo) {
          property.logo = dd.logo || property.propertyImages[0];
        }
      }
      if (dd.city || dd.locality) {
        property.address = {
          city: dd.city || property.address?.city || '',
          locality: dd.locality || property.address?.locality || '',
          state: dd.state || property.address?.state || '',
          fullAddress: dd.fullAddress || property.address?.fullAddress || `${dd.locality || ''}, ${dd.city || ''}`
        };
      }
      if (dd.contactNumber || dd.mobileNumber || dd.phone || dd.mobile || dd.phoneNumber) {
        property.contactNumber = dd.contactNumber || dd.mobileNumber || dd.phone || dd.mobile || dd.phoneNumber;
      }
      if (dd.location) {
        property.location = dd.location;
      }
    }

    if (typeof property.contactNumber === 'string') {
      property.contactNumber = property.contactNumber.trim();
    }
    if (!property.contactNumber) {
      if (property.dynamicData) {
        const keys = ['contactNumber', 'mobileNumber', 'phone', 'mobile', 'phoneNumber'];
        for (const k of keys) {
          const val = typeof property.dynamicData.get === 'function' ? property.dynamicData.get(k) : property.dynamicData[k];
          if (val) {
            property.contactNumber = String(val).trim();
            break;
          }
        }
      }
    }
    if (!property.contactNumber) {
      property.contactNumber = req.user?.phone || req.user?.phoneNumber || req.user?.mobile || '';
    }

    await syncBuilderProjectDetails(property._id, property.dynamicData);
    await applyBuilderProjectFields(property, property.dynamicData);
    await property.save();

    // documents update if provided
    if (payload.documents && Array.isArray(payload.documents)) {
      const lowerType = property.propertyType.toLowerCase();
      const requiredDocs = PROPERTY_DOCUMENTS[lowerType] || [];
      await PropertyDocument.findOneAndUpdate(
        { propertyId: property._id },
        {
          propertyType: lowerType,
          documents: payload.documents.map(d => ({
            type: d.type,
            name: d.name || d.type,
            fileUrl: d.fileUrl,
            isRequired: requiredDocs.includes(d.name || d.type),
          })),
          verificationStatus: 'pending',
          adminRemark: undefined,
          verifiedAt: undefined
        },
        { new: true, upsert: true }
      );
      property.status = 'pending';
      await property.save();
    }

    res.json({ success: true, property });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
};

export const addRoomType = async (req, res) => {
  try {
    const { propertyId } = req.params;
    const { name, inventoryType, roomCategory, maxAdults, maxChildren, bedsPerRoom, totalInventory, pricePerNight, extraAdultPrice, extraChildPrice, images, amenities } = req.body;
    const property = await Property.findById(propertyId);
    if (!property) return res.status(404).json({ message: 'Property not found' });

    if (!pricePerNight) return res.status(400).json({ message: 'pricePerNight required' });

    // For Villa, inventoryType must be 'entire'
    if (property.propertyType === 'villa' && inventoryType !== 'entire') {
      return res.status(400).json({ message: 'Villa must have inventoryType="entire"' });
    }

    if (property.propertyType === 'hotel' && inventoryType !== 'room') {
      return res.status(400).json({ message: 'Hotel must have inventoryType="room"' });
    }

    if (property.propertyType === 'resort' && inventoryType !== 'room') {
      return res.status(400).json({ message: 'Resort must have inventoryType="room"' });
    }

    // For Hostel, inventoryType must be 'bed'
    if (property.propertyType === 'hostel' && inventoryType !== 'bed') {
      return res.status(400).json({ message: 'Hostel must have inventoryType="bed"' });
    }

    // For PG, inventoryType must be 'bed'
    if (property.propertyType === 'pg' && inventoryType !== 'bed') {
      return res.status(400).json({ message: 'PG must have inventoryType="bed"' });
    }

    if (property.propertyType === 'tent' && inventoryType !== 'tent') {
      return res.status(400).json({ message: 'Tent/Campsite must have inventoryType="tent"' });
    }

    // For Homestay, inventoryType can be 'room' or 'entire'
    if (property.propertyType === 'homestay' && !['room', 'entire'].includes(inventoryType)) {
      return res.status(400).json({ message: 'Homestay must have inventoryType="room" or "entire"' });
    }

    const normalizedImages = Array.isArray(images)
      ? images.filter(Boolean)
      : typeof images === 'string'
        ? images.split(',').map(s => s.trim()).filter(Boolean)
        : [];

    const rt = await RoomType.create({
      propertyId,
      name,
      inventoryType,
      roomCategory,
      maxAdults,
      maxChildren,
      bedsPerRoom,
      totalInventory,
      pricePerNight,
      extraAdultPrice,
      extraChildPrice,
      images: normalizedImages,
      amenities
    });
    res.status(201).json({ success: true, roomType: rt });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
};

export const updateRoomType = async (req, res) => {
  try {
    const { propertyId, roomTypeId } = req.params;
    const payload = req.body;

    const property = await Property.findById(propertyId);
    if (!property) return res.status(404).json({ message: 'Property not found' });

    if (String(property.userId) !== String(req.user._id) && req.user.role !== 'admin' && req.user.role !== 'superadmin') {
      return res.status(403).json({ message: 'Not allowed' });
    }

    const roomType = await RoomType.findOne({ _id: roomTypeId, propertyId });
    if (!roomType) return res.status(404).json({ message: 'Room type not found' });

    const updatableFields = [
      'name',
      'inventoryType',
      'roomCategory',
      'maxAdults',
      'maxChildren',
      'bedsPerRoom',
      'totalInventory',
      'pricePerNight',
      'extraAdultPrice',
      'extraChildPrice',
      'images',
      'amenities',
      'isActive'
    ];

    updatableFields.forEach(field => {
      if (Object.prototype.hasOwnProperty.call(payload, field)) {
        roomType[field] = payload[field];
      }
    });

    if (Object.prototype.hasOwnProperty.call(payload, 'images')) {
      if (Array.isArray(payload.images)) {
        roomType.images = payload.images.filter(Boolean);
      } else if (typeof payload.images === 'string') {
        roomType.images = payload.images.split(',').map(s => s.trim()).filter(Boolean);
      } else {
        roomType.images = [];
      }
    }

    if (payload.inventoryType) {
      if (property.propertyType === 'villa' && roomType.inventoryType !== 'entire') {
        return res.status(400).json({ message: 'Villa must have inventoryType="entire"' });
      }
      if (property.propertyType === 'hotel' && roomType.inventoryType !== 'room') {
        return res.status(400).json({ message: 'Hotel must have inventoryType="room"' });
      }
      if (property.propertyType === 'resort' && roomType.inventoryType !== 'room') {
        return res.status(400).json({ message: 'Resort must have inventoryType="room"' });
      }
      if (property.propertyType === 'hostel' && roomType.inventoryType !== 'bed') {
        return res.status(400).json({ message: 'Hostel must have inventoryType="bed"' });
      }
      if (property.propertyType === 'pg' && roomType.inventoryType !== 'bed') {
        return res.status(400).json({ message: 'PG must have inventoryType="bed"' });
      }
      if (property.propertyType === 'tent' && roomType.inventoryType !== 'tent') {
        return res.status(400).json({ message: 'Tent/Campsite must have inventoryType="tent"' });
      }
      if (property.propertyType === 'homestay' && !['room', 'entire'].includes(roomType.inventoryType)) {
        return res.status(400).json({ message: 'Homestay must have inventoryType="room" or "entire"' });
      }
    }

    await roomType.save();

    res.json({ success: true, roomType });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
};

export const deleteRoomType = async (req, res) => {
  try {
    const { propertyId, roomTypeId } = req.params;

    const property = await Property.findById(propertyId);
    if (!property) return res.status(404).json({ message: 'Property not found' });

    if (String(property.userId) !== String(req.user._id) && req.user.role !== 'admin' && req.user.role !== 'superadmin') {
      return res.status(403).json({ message: 'Not allowed' });
    }

    const roomType = await RoomType.findOneAndDelete({ _id: roomTypeId, propertyId });
    if (!roomType) return res.status(404).json({ message: 'Room type not found' });

    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
};

export const upsertDocuments = async (req, res) => {
  try {
    const { propertyId } = req.params;
    const property = await Property.findById(propertyId);
    if (!property) return res.status(404).json({ message: 'Property not found' });
    const required = PROPERTY_DOCUMENTS[property.propertyType] || [];
    const payloadDocs = Array.isArray(req.body.documents) ? req.body.documents : [];
    const doc = await PropertyDocument.findOneAndUpdate(
      { propertyId },
      {
        propertyType: property.propertyType,
        documents: payloadDocs.map(d => ({
          type: d.type,
          name: d.name || d.type,
          fileUrl: d.fileUrl,
          isRequired: required.includes(d.name || d.type)
        })),
        verificationStatus: 'pending',
        adminRemark: undefined,
        verifiedAt: undefined
      },
      { new: true, upsert: true }
    );
    const wasDraft = property.status === 'draft';
    property.status = 'pending';
    property.isLive = false;
    await property.save();

    if (wasDraft) {
      notifyAdminOfNewProperty(property).catch(e => console.error(e));
    }

    res.json({ success: true, property, propertyDocument: doc });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
};

// TEMP DEBUG - Remove after debugging
export const debugProperties = async (req, res) => {
  try {
    const cats = await PropertyCategory.find({}).lean();
    const props = await Property.find({}).select('propertyName propertyType transactionType propertyCategory dynamicCategory status isLive').lean();
    const statusBreakdown = {};
    props.forEach(p => {
      const key = `status:${p.status}|isLive:${p.isLive}`;
      statusBreakdown[key] = (statusBreakdown[key] || 0) + 1;
    });
    res.json({
      categories: cats.map(c => ({ id: c._id, name: c.name, displayName: c.displayName, isActive: c.isActive })),
      totalProperties: props.length,
      statusBreakdown,
      approvedLive: props.filter(p => p.status === 'approved' && p.isLive).map(p => ({
        name: p.propertyName, propertyType: p.propertyType, transactionType: p.transactionType,
        propertyCategory: p.propertyCategory, dynamicCategory: p.dynamicCategory
      })),
      allProperties: props.map(p => ({
        name: p.propertyName, status: p.status, isLive: p.isLive,
        propertyType: p.propertyType, transactionType: p.transactionType,
        propertyCategory: p.propertyCategory, dynamicCategory: p.dynamicCategory
      }))
    });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
};

export const getPublicProperties = async (req, res) => {

  try {
    const {
      ids,
      type,
      minPrice,
      maxPrice,
      amenities,
      lat,
      lng,
      radius = 50, // default 50km
      guests,
      sort,
      subType,
      availability,
      city,
      // Rent specific (bhkType is read below, after free-text BHK lifting)
      furnishing,
      // PG specific
      gender,
      occupancy,
      // Plot specific
      landType,
      // New filters
      minArea,
      maxArea,
      bathrooms,
      postedBy,
      purchaseType,
      propertyCategory,
      transactionType,
      builder,
      excludeAvailability,
      possessionYear,
      userId,
      facing,
      floor,
      projectArea,
      projectDensity,
      tab
    } = req.query;
    let { search, areas, bhkType } = req.query;

    // Free text can hide a configuration: "2bhkk", "2 bedroom sarthak", "two bhk
    // in bengaluru". Lift it into the BHK filter and keep the rest as the text,
    // so "2bhkk" is never searched as if it were a place name.
    const liftBhk = (value) => {
      if (typeof value !== 'string' || !value.trim()) return value;
      const parts = value.split(',').map((s) => s.trim()).filter(Boolean);
      const kept = [];
      parts.forEach((part) => {
        const { values, rest } = extractBhkIntents(part);
        if (values.length) {
          bhkType = [bhkType, ...values].filter(Boolean).join(',');
          if (rest && !/^(in|at|near|for|properties|property|flats?|homes?)$/i.test(rest)) {
            kept.push(rest.replace(/^(in|at|near|for)\s+/i, ''));
          }
        } else {
          kept.push(part);
        }
      });
      return kept.join(',');
    };
    search = liftBhk(search);
    areas = liftBhk(areas);

    // Typo tolerance: each name / place term also searches the stored spellings
    // it's most likely a typo of ("sarthk vila" → "Sarthak Villa"), but only when
    // the term as typed matches nothing — correct input stays precise.
    const areaTerms = typeof areas === 'string'
      ? await Promise.all(areas.split(',').map((a) => a.trim()).filter(Boolean).slice(0, 10).map(resolveTerm))
      : [];
    const searchResolved = typeof search === 'string' && search.trim() ? await resolveTerm(search) : null;
    const { intents: bhkIntents, other: bhkOther } = parseBhkValues(bhkType);

    const pipeline = [];

    // 1. Geospatial Search (Must be first if used)
    if (lat && lng) {
      pipeline.push({
        $geoNear: {
          near: { type: "Point", coordinates: [parseFloat(lng), parseFloat(lat)] },
          distanceField: "distance",
          maxDistance: parseFloat(radius) * 1000, // convert km to meters
          spherical: true,
          query: { status: 'approved', isLive: true }
        }
      });
    } else {
      // Basic match if no geo
      pipeline.push({ $match: { status: 'approved', isLive: true } });
    }

    // 2. Text/Filter Match
    const matchConditions = {};

    if (ids) {
      const idsList = ids.split(',').map(id => id.trim()).filter(id => mongoose.Types.ObjectId.isValid(id));
      if (idsList.length > 0) {
        matchConditions._id = { $in: idsList.map(id => new mongoose.Types.ObjectId(id)) };
      }
    }

    if (type && type !== 'all') {
      const typesList = type.split(',').map(t => t.trim()).filter(Boolean);

      const dynamicTypes = typesList.filter(t => mongoose.Types.ObjectId.isValid(t));
      const staticTypes = typesList.filter(t => !mongoose.Types.ObjectId.isValid(t)).map(t => t.toLowerCase());

      const parentToSubtypesMap = {
        'office': [
          'Ready to move office space',
          'Bare shell office space',
          'Co-working office space'
        ],
        'retail': [
          'Commercial Shops',
          'Commercial Showrooms'
        ],
        'plot / land': [
          'Commercial Land/Inst. Land',
          'Agricultural/Farm Land',
          'Industrial Lands/Plots'
        ],
        'storage': [
          'Ware House',
          'Cold Storage'
        ],
        'industry': [
          'Factory',
          'Manufacturing'
        ],
        'hospitality': [
          'Hotel/Resorts',
          'Guest-House/Banquet-Halls'
        ]
      };

      const expandSubtypes = (list) => {
        const expanded = [...list];
        list.forEach(item => {
          const lower = item.toLowerCase();
          if (parentToSubtypesMap[lower]) {
            expanded.push(...parentToSubtypesMap[lower]);
          }
        });
        return expanded;
      };

      if (dynamicTypes.length > 0 && staticTypes.length > 0) {
        const expandedStaticTypes = expandSubtypes(staticTypes);
        matchConditions.$or = [
          { propertyType: { $in: expandedStaticTypes.map(t => new RegExp('^' + t.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&') + '$', 'i')) } },
          { dynamicCategory: { $in: dynamicTypes.map(id => new mongoose.Types.ObjectId(id)) } }
        ];
      } else if (dynamicTypes.length > 0) {
        const categoryIds = dynamicTypes.map(id => new mongoose.Types.ObjectId(id));
        const categories = await PropertyCategory.find({ _id: { $in: categoryIds } }).select('displayName name').lean();

        const fallbackPropertyTypes = new Set();
        const fallbackTransactionTypes = new Set();

        for (const cat of categories) {
          const dn = (cat.displayName || cat.name || '').toLowerCase();
          if (dn.includes('pg') || dn.includes('hostel') || dn.includes('co-living') || dn.includes('paying guest')) {
            fallbackPropertyTypes.add('pg').add('hostel').add('paying guest');
            fallbackTransactionTypes.add('PG').add('Paying Guest');
          }
          else if (dn.includes('buy') || dn.includes('sell')) {
            fallbackTransactionTypes.add('Sell');
          }
          else if (dn.includes('rent') || dn.includes('lease')) {
            fallbackTransactionTypes.add('Rent').add('Rent / Lease');
          }
          else if (dn.includes('plot') || dn.includes('land')) {
            fallbackPropertyTypes.add('plot').add('plots').add('plot / land');
          }
          else if (dn === 'villa') fallbackPropertyTypes.add('villa');
          else if (dn === 'hotel') fallbackPropertyTypes.add('hotel');
          else if (dn === 'resort') fallbackPropertyTypes.add('resort');
          else if (dn === 'homestay') fallbackPropertyTypes.add('homestay');
          else if (dn === 'tent') fallbackPropertyTypes.add('tent');
        }

        const fallbackList = [...fallbackPropertyTypes];
        const fallbackTxnList = [...fallbackTransactionTypes];

        const orConditions = [
          { dynamicCategory: { $in: categoryIds } }
        ];

        if (fallbackList.length > 0) {
          const expandedFallbackList = expandSubtypes(fallbackList);
          const regexes = expandedFallbackList.map(type => new RegExp('^' + type.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&') + '$', 'i'));
          orConditions.push({ propertyType: { $in: regexes } });
        }

        if (fallbackTxnList.length > 0) {
          orConditions.push({ transactionType: { $in: fallbackTxnList } });
        }

        matchConditions.$or = orConditions;
      } else if (staticTypes.length > 0) {
        const fallbackPropertyTypes = new Set();
        const fallbackTransactionTypes = new Set();
        const fallbackStaticTypes = [];

        for (const t of staticTypes) {
          if (t === 'pg' || t === 'hostel' || t === 'co-living' || t === 'paying guest') {
            fallbackPropertyTypes.add('pg').add('hostel').add('paying guest');
            fallbackTransactionTypes.add('PG').add('Paying Guest');
          }
          else if (t === 'buy' || t === 'sell') {
            fallbackTransactionTypes.add('Sell');
          }
          else if (t === 'rent' || t === 'lease') {
            fallbackTransactionTypes.add('Rent').add('Rent / Lease');
          }
          else if (t === 'plot' || t === 'plots' || t === 'land') {
            fallbackPropertyTypes.add('plot').add('plots').add('plot / land');
          }
          else {
            fallbackStaticTypes.push(t);
          }
        }

        const orConditions = [];

        if (fallbackPropertyTypes.size > 0) {
          const expandedFallbackPropertyTypes = expandSubtypes([...fallbackPropertyTypes]);
          const regexes = expandedFallbackPropertyTypes.map(type => new RegExp('^' + type.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&') + '$', 'i'));
          orConditions.push({ propertyType: { $in: regexes } });
        }

        if (fallbackTransactionTypes.size > 0) {
          orConditions.push({ transactionType: { $in: [...fallbackTransactionTypes] } });
        }

        if (fallbackStaticTypes.length > 0) {
          const expandedFallbackStaticTypes = expandSubtypes(fallbackStaticTypes);
          const regexes = expandedFallbackStaticTypes.map(t => new RegExp('^' + t.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&') + '$', 'i'));
          orConditions.push({ propertyType: { $in: regexes } });
        }

        if (orConditions.length > 0) {
          matchConditions.$or = orConditions;
        }
      }
    }

    if (searchResolved) {
      const regexes = [safeRegex(search), ...termRegexes(searchResolved)];
      const searchOr = [
        'propertyName', 'propertyTitle', 'title', 'rentDetails.societyName', 'buyDetails.societyName',
        'address.city', 'address.area', 'address.locality', 'address.fullAddress', 'dynamicData.locality', 'dynamicData.city',
        'propertyType', 'transactionType', 'propertyCategory', 'description', 'shortDescription'
      ].map((f) => ({ [f]: { $in: regexes } }));

      if (matchConditions.$or) {
        matchConditions.$and = [
          { $or: matchConditions.$or },
          { $or: searchOr }
        ];
        delete matchConditions.$or;
      } else {
        matchConditions.$or = searchOr;
      }
    }

    if (amenities) {
      const amList = Array.isArray(amenities) ? amenities : amenities.split(',');
      const actualAmenities = [];

      amList.forEach(am => {
        const lowerAm = am.trim().toLowerCase();
        if (lowerAm === 'with photos') {
          matchConditions.propertyImages = { $exists: true, $not: { $size: 0 } };
        } else if (lowerAm === 'with videos') {
          matchConditions.videoUrl = { $exists: true, $ne: '' };
        } else if (lowerAm === 'verified properties' || lowerAm === 'verified') {
          matchConditions.isVerified = true;
        } else {
          actualAmenities.push(am.trim());
        }
      });

      if (actualAmenities.length > 0) {
        const amRegexes = actualAmenities.map(a => new RegExp(a.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'), 'i'));
        const amMatch = {
          $or: [
            { amenities: { $in: amRegexes } },
            { 'dynamicData.amenities': { $in: amRegexes } },
            { 'dynamicData.propertyFeatures': { $in: amRegexes } },
            { highlights: { $in: amRegexes } }
          ]
        };

        if (matchConditions.$and) {
          matchConditions.$and.push(amMatch);
        } else if (matchConditions.$or) {
          const existingOr = matchConditions.$or;
          delete matchConditions.$or;
          matchConditions.$and = [{ $or: existingOr }, amMatch];
        } else {
          matchConditions.$or = amMatch.$or;
        }
      }
    }

    // 2.1 Property Specific Filters
    // Several values are a union ("2BHK,3BHK,4BHK" = any of them). A listing
    // offers a configuration if it's in its structured data (incl. builder
    // projects' per-unit `unitConfigurations`), its name/title ("Sarthak Villa –
    // 2 & 3 BHK") or its description. "2 & 3 BHK" / "2/3 BHK" count for both;
    // "12 BHK" never counts as 2. Ranking below puts the stronger match first.
    // On the combined Buy/Plots tab, filters that only make sense for a building
    // (bedrooms, construction status) narrow the homes but never drop the plots.
    const orPlots = (cond) => (String(tab || '').trim().toLowerCase() === 'buy-plots'
      ? { $or: [cond, buildTabFilter('plots')] }
      : cond);

    if (bhkIntents.length || bhkOther.length) {
      const bhkMatch = orPlots(buildBhkMatch(bhkIntents, bhkOther));

      if (matchConditions.$and) {
        matchConditions.$and.push(bhkMatch);
      } else if (matchConditions.$or) {
        const existingOr = matchConditions.$or;
        delete matchConditions.$or;
        matchConditions.$and = [{ $or: existingOr }, bhkMatch];
      } else {
        matchConditions.$or = bhkMatch.$or;
      }
    }

    if (furnishing) {
      const furnishValues = furnishing.split(',').map(f => f.trim());
      const furnishRegexList = furnishValues.map(f => {
        if (/fully/i.test(f)) return /fully|furnished/i;
        if (/semi/i.test(f)) return /semi/i;
        if (/unfurnished/i.test(f)) return /unfurnished/i;
        return new RegExp(f.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'), 'i');
      });

      const furnishMatch = {
        $or: [
          { 'dynamicData.furnishingStatus': { $in: furnishRegexList } },
          { 'dynamicData.furnishing': { $in: furnishRegexList } },
          { 'rentDetails.furnishing': { $in: furnishRegexList } },
          { 'buyDetails.furnishing': { $in: furnishRegexList } }
        ]
      };

      if (matchConditions.$and) {
        matchConditions.$and.push(furnishMatch);
      } else if (matchConditions.$or) {
        const existingOr = matchConditions.$or;
        delete matchConditions.$or;
        matchConditions.$and = [{ $or: existingOr }, furnishMatch];
      } else {
        matchConditions.$or = furnishMatch.$or;
      }
    }
    if (gender) {
      const genders = gender.split(',').map(g => g.trim());
      const expandedGenders = [];
      genders.forEach(g => {
        expandedGenders.push(g);
        if (g.toLowerCase() === 'co-ed') expandedGenders.push('unisex');
        if (g.toLowerCase() === 'unisex') expandedGenders.push('co-ed');
      });
      const genderList = expandedGenders.map(g => safeRegex(g, { exact: true }));
      // Check both pgType (old) and pgDetails.gender (new)
      const genderMatch = {
        $or: [
          { pgType: { $in: genderList } },
          { 'pgDetails.gender': { $in: genderList } },
          { 'rentDetails.tenantPreference': { $in: genderList } }
        ]
      };

      if (matchConditions.$and) {
        matchConditions.$and.push(genderMatch);
      } else if (matchConditions.$or) {
        // If we have a global $or (from search), we must move it to $and to keep boolean logic correct
        const existingOr = matchConditions.$or;
        delete matchConditions.$or;
        matchConditions.$and = [{ $or: existingOr }, genderMatch];
      } else {
        // No search/other $or, just use genderMatch $or
        matchConditions.$or = genderMatch.$or;
      }
    }
    if (occupancy) {
      const occList = occupancy.split(',').map(o => safeRegex(o.trim(), { exact: true }));
      matchConditions['pgDetails.occupancy'] = { $in: occList };
    }
    if (landType) {
      const landList = landType.split(',').map(l => safeRegex(l.trim(), { exact: true }));
      matchConditions['plotDetails.landType'] = { $in: landList };
    }

    if (propertyCategory && propertyCategory !== 'all') {
      if (propertyCategory.toLowerCase() === 'commercial') {
        // Strict filter for Commercial
        matchConditions.propertyCategory = /^Commercial$/i;
      } else if (propertyCategory.toLowerCase() === 'residential') {
        // For Residential, include properties with null/missing propertyCategory (likely residential)
        const residentialCondition = {
          $or: [
            { propertyCategory: /^Residential$/i },
            { propertyCategory: { $exists: false } },
            { propertyCategory: null },
            { propertyCategory: '' }
          ]
        };
        if (matchConditions.$and) {
          matchConditions.$and.push(residentialCondition);
        } else if (matchConditions.$or) {
          const existingOr = matchConditions.$or;
          delete matchConditions.$or;
          matchConditions.$and = [{ $or: existingOr }, residentialCondition];
        } else {
          matchConditions.$or = residentialCondition.$or;
        }
      } else if (propertyCategory.toLowerCase() === 'project' || propertyCategory.toLowerCase() === 'projects') {
        matchConditions.propertyCategory = /^Project$/i;
      } else if (propertyCategory.toLowerCase() === 'property' || propertyCategory.toLowerCase() === 'properties') {
        // A "Property" is any listing that is NOT explicitly a Builder Project
        matchConditions.propertyCategory = { $not: /^Project$/i };
      }
    }

    if (transactionType && transactionType !== 'all') {
      const tokens = transactionType.split(',').map(t => t.trim().toLowerCase());
      const txnRegexes = [];
      // Older listings carry no transactionType; the deal lives in propertyType
      // ("buy" / "plot" / "rent" / "pg"), so match those too or they never show.
      const legacyTypes = [];
      tokens.forEach(t => {
        if (t === 'sell' || t === 'buy') {
          txnRegexes.push(/Sell|Buy/i);
          legacyTypes.push(/^(buy|sell|plots?|plot\s*\/\s*land)$/i);
        } else if (t === 'rent' || t === 'lease') {
          txnRegexes.push(/Rent|Lease/i);
          legacyTypes.push(/^rent$/i);
        } else if (t === 'pg' || t === 'paying guest') {
          txnRegexes.push(/Paying Guest|PG/i);
          legacyTypes.push(/^(pg|hostel|paying guest|co-living)$/i);
        } else if (t) {
          txnRegexes.push(new RegExp('^' + t.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&') + '$', 'i'));
        }
      });

      if (txnRegexes.length > 0) {
        const txnMatch = legacyTypes.length
          ? {
              $or: [
                { transactionType: { $in: txnRegexes } },
                { transactionType: { $in: [null, ''] }, propertyType: { $in: legacyTypes } }
              ]
            }
          : { transactionType: { $in: txnRegexes } };
        if (matchConditions.$and) {
          matchConditions.$and.push(txnMatch);
        } else if (matchConditions.$or) {
          const existingOr = matchConditions.$or;
          delete matchConditions.$or;
          matchConditions.$and = [{ $or: existingOr }, txnMatch];
        } else {
          matchConditions.$and = [txnMatch];
        }
      }
    }

    if (req.query.foodIncluded === 'true') {
      matchConditions['pgDetails.foodIncluded'] = true;
    }

    if (subType) {
      const subTypeList = subType.split(',').map(s => s.trim()).filter(Boolean);
      if (subTypeList.length > 0) {
        // Search-sheet chips use short names; listings store the exact type of
        // the form that created them (owner forms: "Plot / Land", "Ready to move
        // office space", "Commercial Shops"…; builder wizard: "Villa", "Plot",
        // "Land", "Commercial"…). Map each chip to every stored spelling, or the
        // chip matches nothing.
        const SUBTYPE_ALIASES = [
          // Generic plot chip (Plots tab default, Commercial tab "Plot / Land")
          { test: /^plots?(\s*\/\s*lands?)?$|^lands?$/i, match: [/^(plots?|lands?|plot\s*\/\s*land)$/i, /^commercial\s*land/i, /^agricultural\s*\/?\s*farm\s*land$/i, /^industrial\s*lands?/i] },
          { test: /^residential\s*plot/i, match: [/^(plots?|lands?|plot\s*\/\s*land|residential\s*plots?)$/i] },
          { test: /^commercial\s*land/i, match: [/^commercial\s*land/i] },
          { test: /^agricultural/i, match: [/^agricultural\s*\/?\s*farm\s*land$/i] },
          { test: /^industrial\s*(plot|land)/i, match: [/^industrial\s*(lands?|plots?)/i] },
          // "Independent House / Villa" vs builder "Villa" / older "Independent House"
          { test: /villa|independent\s*house/i, match: [/^(independent\s*house\s*\/\s*villa|villas?|independent\s*house)$/i] },
          { test: /^(apartments?|flats?)$/i, match: [/^(apartments?|flats?)$/i] },
          { test: /^farm\s*-?\s*house$/i, match: [/^farm\s*-?\s*house$/i] },
          // Commercial parent chips → the owner-form sub-types under them
          { test: /^office$/i, match: [/office\s*space/i, /^office$/i] },
          { test: /^retail$/i, match: [/^commercial\s*(shops?|showrooms?)$/i, /^retail$/i, /^shops?$/i, /^showrooms?$/i] },
          { test: /^storage$/i, match: [/^ware\s*house$/i, /^cold\s*storage$/i, /^storage$/i] },
          { test: /^industry$/i, match: [/^factory$/i, /^manufacturing$/i, /^industry$/i] },
          { test: /^hospitality$/i, match: [/^hotel\s*\/\s*resorts?$/i, /^guest-?\s*house/i, /^hospitality$/i] }
        ];

        const subTypeRegexes = subTypeList.flatMap(s => {
          const alias = SUBTYPE_ALIASES.find(a => a.test.test(s));
          if (alias) return alias.match;
          // Any spacing around "/" — forms store both "1 RK / Studio Apartment"
          // and "1 RK/ Studio Apartment". Collapse it first, then escape.
          const escaped = s.replace(/\s*\/\s*/g, '/').replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
          const flexSlash = escaped.replace(/\\\//g, '\\s*\\/\\s*');
          return [new RegExp('^' + flexSlash + '$', 'i')];
        });
        matchConditions.propertyType = { $in: subTypeRegexes };
      }
    }

    if (availability) {
      const availList = availability.split(',').map(a => a.trim()).filter(Boolean);
      if (availList.length > 0) {
        const availRegexes = availList.map(a => new RegExp('^' + a.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&') + '$', 'i'));

        const availabilityOr = [
          { 'dynamicData.availability': { $in: availRegexes } },
          { 'dynamicData.availabilityStatus': { $in: availRegexes } },
          { 'dynamicData.possessionStatus': { $in: availRegexes } },
          { 'buyDetails.availabilityStatus': { $in: availRegexes } },
          { 'rentDetails.availabilityStatus': { $in: availRegexes } },
          { 'possessionStatus': { $in: availRegexes } },
          { 'availabilityStatus': { $in: availRegexes } }
        ];

        // If user selected all main availability statuses, also include properties with missing/null availability so they are not hidden
        if (availList.length >= 3 || (availList.some(a => /ready/i.test(a)) && availList.some(a => /under/i.test(a)))) {
          availabilityOr.push(
            { 'dynamicData.availability': { $exists: false } },
            { 'dynamicData.availability': null },
            { 'buyDetails.availabilityStatus': { $exists: false } }
          );
        }

        const availabilityMatch = orPlots({ $or: availabilityOr });

        if (matchConditions.$and) {
          matchConditions.$and.push(availabilityMatch);
        } else if (matchConditions.$or) {
          const existingOr = matchConditions.$or;
          delete matchConditions.$or;
          matchConditions.$and = [{ $or: existingOr }, availabilityMatch];
        } else {
          matchConditions.$or = availabilityMatch.$or;
        }
      }
    }

    if (excludeAvailability) {
      const excludeList = excludeAvailability.split(',').map(a => a.trim()).filter(Boolean);
      if (excludeList.length > 0) {
        const excludeRegexes = excludeList.map(a => new RegExp('^' + a.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&') + '$', 'i'));
        const excludeMatch = {
          $and: [
            { 'dynamicData.availability': { $not: { $in: excludeRegexes } } },
            { 'dynamicData.availabilityStatus': { $not: { $in: excludeRegexes } } }
          ]
        };

        if (matchConditions.$and) {
          matchConditions.$and.push(excludeMatch);
        } else if (matchConditions.$or) {
          const existingOr = matchConditions.$or;
          delete matchConditions.$or;
          matchConditions.$and = [{ $or: existingOr }, excludeMatch];
        } else {
          matchConditions.$and = [excludeMatch];
        }
      }
    }

    if (possessionYear) {
      const year = parseInt(possessionYear, 10);
      if (!isNaN(year)) {
        // If exact year or 'after 2030'
        if (possessionYear === '2030+') {
          matchConditions['dynamicData.possessionYear'] = { $gt: 2030 };
        } else {
          matchConditions['dynamicData.possessionYear'] = year;
        }
      } else if (possessionYear === '2030+') {
        matchConditions['dynamicData.possessionYear'] = { $gt: 2030 };
      }
    }

    if (city) {
      // Unanchored + matches area/fullAddress too — a listing's location is
      // free text set by whoever created it (GPS reverse-geocode or manual
      // entry), not tied to any admin-curated location list. A search for
      // "Koramangala" needs to match a listing whose city is "Bengaluru" but
      // whose area is "Koramangala", and "Bengaluru" should still match a
      // listing tagged "Bengaluru North" — hence unanchored, multi-field.
      const escapedCity = city.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
      const cityRegex = new RegExp(escapedCity, 'i');
      const cityMatch = {
        $or: [
          { 'address.city': cityRegex },
          { 'address.district': cityRegex },
          { 'address.area': cityRegex },
          { 'address.fullAddress': cityRegex },
          // Home sections fall back to dynamicData.city, so search must too
          { 'dynamicData.city': cityRegex }
        ]
      };

      if (matchConditions.$and) {
        matchConditions.$and.push(cityMatch);
      } else if (matchConditions.$or) {
        const existingOr = matchConditions.$or;
        delete matchConditions.$or;
        matchConditions.$and = [{ $or: existingOr }, cityMatch];
      } else {
        matchConditions.$or = cityMatch.$or;
      }
    }

    if (areaTerms.length) {
      const areaQueries = areaTerms.map(resolved => {
        // The term as typed (forgiving doubled letters / spacing) plus, when that
        // finds nothing, the stored names it's most likely a typo of.
        const regexes = [new RegExp(escapeRegex(resolved.term), 'i'), ...termRegexes(resolved)];
        // Same name / place fields the search-sheet suggestions read, so every
        // suggested listing is found again here.
        return {
          $or: [
            'address.area', 'address.locality', 'propertyName', 'propertyTitle', 'title',
            'rentDetails.societyName', 'buyDetails.societyName', 'dynamicData.locality',
            'dynamicData.city', 'dynamicData.projectName', 'address.city', 'address.district',
            'address.state', 'address.fullAddress'
          ].map(f => ({ [f]: { $in: regexes } }))
        };
      });
      const areaMatch = { $or: areaQueries };

      if (matchConditions.$and) {
        matchConditions.$and.push(areaMatch);
      } else if (matchConditions.$or) {
        const existingOr = matchConditions.$or;
        delete matchConditions.$or;
        matchConditions.$and = [{ $or: existingOr }, areaMatch];
      } else {
        matchConditions.$or = areaMatch.$or;
      }
    }

    // Area filters
    if (minArea || maxArea) {
      const minA = parseInt(minArea);
      const maxA = parseInt(maxArea);
      const areaMatchList = [];

      const constructAreaQuery = (field) => {
        const conditions = [];
        if (!isNaN(minA)) {
          conditions.push({ $gte: [{ $convert: { input: `$${field}`, to: "double", onError: null, onNull: null } }, minA] });
        }
        if (!isNaN(maxA)) {
          conditions.push({ $lte: [{ $convert: { input: `$${field}`, to: "double", onError: null, onNull: null } }, maxA] });
        }
        return { $expr: { $and: conditions } };
      };

      areaMatchList.push(constructAreaQuery('buyDetails.area.superBuiltUp'));
      areaMatchList.push(constructAreaQuery('buyDetails.area.carpet'));
      areaMatchList.push(constructAreaQuery('plotDetails.plotArea'));
      areaMatchList.push(constructAreaQuery('dynamicData.carpetArea'));
      areaMatchList.push(constructAreaQuery('dynamicData.plotArea'));
      areaMatchList.push(constructAreaQuery('dynamicData.superArea'));

      const areaCondition = { $or: areaMatchList };
      if (matchConditions.$and) {
        matchConditions.$and.push(areaCondition);
      } else if (matchConditions.$or) {
        const existingOr = matchConditions.$or;
        delete matchConditions.$or;
        matchConditions.$and = [{ $or: existingOr }, areaCondition];
      } else {
        matchConditions.$or = areaCondition.$or;
      }
    }

    // Bathroom filter
    if (bathrooms) {
      const minBath = parseInt(bathrooms);
      if (!isNaN(minBath) && minBath > 0) {
        const bathCondition = {
          $or: [
            { 'dynamicData.bathrooms': minBath },
            { 'dynamicData.bathrooms': String(minBath) },
            { 'dynamicData.bathrooms': { $in: Array.from({ length: 5 }, (_, i) => String(minBath + i)) } },
            { 'dynamicData.bathrooms': '4+' }
          ]
        };
        if (matchConditions.$and) {
          matchConditions.$and.push(bathCondition);
        } else if (matchConditions.$or) {
          const existingOr = matchConditions.$or;
          delete matchConditions.$or;
          matchConditions.$and = [{ $or: existingOr }, bathCondition];
        } else {
          matchConditions.$or = bathCondition.$or;
        }
      }
    }

    // Helper to safely append $and / $or conditions
    const pushCondition = (cond) => {
      if (matchConditions.$and) {
        matchConditions.$and.push(cond);
      } else if (matchConditions.$or) {
        const existingOr = matchConditions.$or;
        delete matchConditions.$or;
        matchConditions.$and = [{ $or: existingOr }, cond];
      } else {
        matchConditions.$or = cond.$or || [cond];
      }
    };

    // Facing Direction Filter
    if (facing) {
      const facingList = facing.split(',').map(f => f.trim().replace(/ Facing$/i, ''));
      const facingRegexes = facingList.map(f => new RegExp(f.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'), 'i'));
      pushCondition({
        $or: [
          { 'dynamicData.facing': { $in: facingRegexes } },
          { 'dynamicData.facingDirection': { $in: facingRegexes } },
          { 'plotDetails.facing': { $in: facingRegexes } },
          { 'buyDetails.facing': { $in: facingRegexes } },
          { 'rentDetails.facing': { $in: facingRegexes } }
        ]
      });
    }

    // Floor Preference Filter
    if (floor) {
      const floorList = floor.split(',').map(f => f.trim());
      const floorOr = [];
      floorList.forEach(fl => {
        const lower = fl.toLowerCase();
        if (lower.includes('ground')) {
          floorOr.push({ 'dynamicData.floorNumber': { $in: [0, '0', 'Ground', 'ground'] } });
          floorOr.push({ 'dynamicData.floor': { $in: [0, '0', 'Ground', 'ground'] } });
        } else if (lower.includes('1st to 4th')) {
          floorOr.push({ 'dynamicData.floorNumber': { $in: [1, 2, 3, 4, '1', '2', '3', '4'] } });
        } else if (lower.includes('5th to 8th')) {
          floorOr.push({ 'dynamicData.floorNumber': { $in: [5, 6, 7, 8, '5', '6', '7', '8'] } });
        } else if (lower.includes('9th to 12th')) {
          floorOr.push({ 'dynamicData.floorNumber': { $in: [9, 10, 11, 12, '9', '10', '11', '12'] } });
        } else if (lower.includes('top')) {
          floorOr.push({ 'dynamicData.floorPreference': /top/i });
        } else {
          floorOr.push({ 'dynamicData.floorNumber': new RegExp(fl.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'), 'i') });
        }
      });
      if (floorOr.length > 0) pushCondition({ $or: floorOr });
    }

    // Project Area Filter
    if (projectArea) {
      const paList = projectArea.split(',').map(p => p.trim());
      const paOr = [];
      paList.forEach(pa => {
        const lower = pa.toLowerCase();
        if (lower.includes('less than 1')) {
          paOr.push({ 'dynamicData.totalLandArea': { $lt: 1 } });
        } else if (lower.includes('1 to 5')) {
          paOr.push({ 'dynamicData.totalLandArea': { $gte: 1, $lte: 5 } });
        } else if (lower.includes('5 to 10')) {
          paOr.push({ 'dynamicData.totalLandArea': { $gte: 5, $lte: 10 } });
        } else if (lower.includes('more than 10')) {
          paOr.push({ 'dynamicData.totalLandArea': { $gt: 10 } });
        } else {
          paOr.push({ 'dynamicData.projectArea': new RegExp(pa.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'), 'i') });
        }
      });
      if (paOr.length > 0) pushCondition({ $or: paOr });
    }

    // Project Density Filter
    if (projectDensity) {
      const pdList = projectDensity.split(',').map(p => new RegExp(p.trim().replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'), 'i'));
      pushCondition({
        $or: [
          { 'dynamicData.projectDensity': { $in: pdList } },
          { 'dynamicData.density': { $in: pdList } }
        ]
      });
    }

    // Projects Filter
    if (req.query.projects) {
      const projList = req.query.projects.split(',').map(p => p.trim()).filter(Boolean);
      const validProjectIds = projList.filter(id => mongoose.Types.ObjectId.isValid(id)).map(id => new mongoose.Types.ObjectId(id));
      const projectNames = projList.filter(id => !mongoose.Types.ObjectId.isValid(id)).map(name => new RegExp(name.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'), 'i'));

      const projOr = [];
      if (validProjectIds.length > 0) {
        projOr.push({ _id: { $in: validProjectIds } });
        projOr.push({ dynamicCategory: { $in: validProjectIds } });
      }
      if (projectNames.length > 0) {
        projOr.push({ propertyName: { $in: projectNames } });
        projOr.push({ 'dynamicData.projectName': { $in: projectNames } });
      }
      if (projOr.length > 0) pushCondition({ $or: projOr });
    }

    // RERA Approved Filter
    if (req.query.reraApproved === 'Yes' || req.query.reraApproved === 'true') {
      pushCondition({
        $or: [
          { 'dynamicData.reraApproved': { $in: ['Yes', 'yes', true] } },
          { 'dynamicData.isReraApproved': { $in: ['Yes', 'yes', true] } },
          { 'dynamicData.reraNumber': { $exists: true, $ne: '' } },
          { isReraApproved: true }
        ]
      });
    }

    // Age of Property Filter
    if (req.query.ageOfProperty) {
      const ageList = req.query.ageOfProperty.split(',').map(a => new RegExp(a.trim().replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'), 'i'));
      pushCondition({
        $or: [
          { 'dynamicData.propertyAge': { $in: ageList } },
          { 'dynamicData.ageOfProperty': { $in: ageList } }
        ]
      });
    }

    // Posted by filter will be applied after user lookup below to correctly filter by user.role (owner, broker, builder)

    // Purchase type filter
    if (purchaseType) {
      const pTypes = purchaseType.split(',').map(p => p.trim().toLowerCase());
      const pMatch = [];
      if (pTypes.includes('resale')) {
        pMatch.push({
          $or: [
            { 'buyDetails.ownership': { $exists: true } },
            { 'dynamicData.purchaseType': 'Resale' },
            { 'dynamicData.propertyAge': { $exists: true } }
          ]
        });
      }
      if (pTypes.includes('new bookings') || pTypes.includes('new') || pTypes.includes('new launch')) {
        pMatch.push({
          $or: [
            { 'dynamicData.purchaseType': 'New Bookings' },
            { 'dynamicData.availability': { $in: ['Under construction', 'Pre Launch'] } },
            { 'dynamicData.availabilityStatus': { $in: ['Under construction', 'Pre Launch'] } }
          ]
        });
      }
      if (pMatch.length > 0) {
        const purchaseMatch = { $or: pMatch };
        if (matchConditions.$and) {
          matchConditions.$and.push(purchaseMatch);
        } else if (matchConditions.$or) {
          const existingOr = matchConditions.$or;
          delete matchConditions.$or;
          matchConditions.$and = [{ $or: existingOr }, purchaseMatch];
        } else {
          matchConditions.$or = purchaseMatch.$or;
        }
      }
    }

    if (builder) {
      const builderIds = builder.split(',').map(id => id.trim()).filter(id => mongoose.Types.ObjectId.isValid(id));
      if (builderIds.length > 0) {
        matchConditions.userId = { $in: builderIds.map(id => new mongoose.Types.ObjectId(id)) };
      }
    }

    if (userId) {
      if (mongoose.Types.ObjectId.isValid(userId)) {
        matchConditions.userId = new mongoose.Types.ObjectId(userId);
      }
    }

    // Search-sheet tab: only listings posted under that tab, using the same rule as
    // the suggestions, so a suggestion never opens results from another tab.
    if (tab) {
      const tabFilter = buildTabFilter(tab);
      if (Object.keys(tabFilter).length > 0) pushCondition(tabFilter);
    }

    if (Object.keys(matchConditions).length > 0) {
      pipeline.push({ $match: matchConditions });
    }

    // --- SUBSCRIPTION RANKING BOOST ---
    pipeline.push(
      {
        $lookup: {
          from: 'users',
          localField: 'userId',
          foreignField: '_id',
          as: 'user',
          // SECURITY: this endpoint is public and unauthenticated. A bare
          // $lookup pulls the ENTIRE user document into every search result —
          // password hash, aadhaar/PAN numbers and their document URLs, and
          // the live OTP. Note that Mongoose `select: false` (which protects
          // `otp` on normal queries) does NOT apply inside an aggregation
          // $lookup, so it has to be an explicit allow-list here.
          //
          // `role` (postedBy filter), `subscription.planId` (the plan lookup
          // below), plus the public display fields the listing card shows
          // ("Posted by <name>", builder company + verified badge).
          pipeline: [
            {
              $project: {
                _id: 1,
                role: 1,
                name: 1,
                'subscription.planId': 1,
                'builderProfile.companyName': 1,
                'builderProfile.approvalStatus': 1
              }
            }
          ]
        }
      },
      { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: 'subscriptionplans',
          localField: 'user.subscription.planId',
          foreignField: '_id',
          as: 'plan'
        }
      },
      { $unwind: { path: '$plan', preserveNullAndEmptyArrays: true } },
      {
        $addFields: {
          // Two subscription systems currently coexist (see
          // SUBSCRIPTION-FLOW-CURRENT-STATE.md): the legacy account-level plan
          // looked up above, and the new property-level Subscription, which is
          // denormalised directly onto `promotion` at purchase time so this
          // pipeline never needs another $lookup per result. A listing counts
          // as boosted only while its own promotion window is still open —
          // `promotion.isActive` is cleared by the hourly expiry sweep, but
          // checking `expiryDate` here too means a result is never over-ranked
          // in the up-to-an-hour gap before that sweep runs.
          //
          // The mode check is not redundant with the purchase-time guard. A
          // listing's transactionType can change after a boost is bought (an
          // owner switching a listing from Sell to Rent, an admin edit), which
          // would otherwise leave a Sale boost quietly ranking a rental — the
          // exact cross-mode leak the architecture forbids. Verified: without
          // this arm a rental boost of weight 100 lifted a sale listing.
          promotionLive: {
            $and: [
              { $eq: ['$promotion.isActive', true] },
              { $gt: [{ $ifNull: ['$promotion.expiryDate', new Date(0)] }, new Date()] },
              {
                $eq: [
                  { $ifNull: ['$promotion.mode', 'sale'] },
                  {
                    $let: {
                      vars: { t: { $toLower: { $ifNull: ['$transactionType', ''] } } },
                      in: {
                        $cond: [
                          {
                            $or: [
                              { $regexMatch: { input: '$$t', regex: 'rent' } },
                              { $regexMatch: { input: '$$t', regex: 'lease' } },
                              { $eq: ['$$t', 'pg'] }
                            ]
                          },
                          'rental',
                          'sale'
                        ]
                      }
                    }
                  }
                ]
              }
            ]
          }
        }
      },
      {
        $addFields: {
          rankingWeight: {
            $add: [
              { $ifNull: ['$plan.rankingWeight', 0] },
              { $cond: ['$promotionLive', { $ifNull: ['$promotion.weight', 0] }, 0] }
            ]
          },
          hasVerifiedTag: {
            $or: [
              { $ifNull: ['$plan.hasVerifiedTag', false] },
              { $cond: ['$promotionLive', { $ifNull: ['$promotion.verifiedBadge', false] }, false] }
            ]
          },
          isShowcased: { $cond: ['$promotionLive', { $ifNull: ['$promotion.showcase', false] }, false] },
          // Plan ladder position: RM 3 > Premium 2 > Basic 1 > Free 0.
          // Listings promoted before tierRank existed fall back to their tier name.
          tierRank: {
            $cond: [
              '$promotionLive',
              {
                $ifNull: [
                  '$promotion.tierRank',
                  {
                    $switch: {
                      branches: [
                        { case: { $eq: ['$promotion.planTier', 'relationship_manager'] }, then: 3 },
                        { case: { $eq: ['$promotion.planTier', 'premium'] }, then: 2 }
                      ],
                      default: 1
                    }
                  }
                ]
              },
              0
            ]
          }
        }
      }
    );

    // --- RELEVANCE SCORE ---
    // Everything reaching this point has already passed the hard filters
    // above (city/type/BHK/price/etc. are $match conditions, not soft
    // preferences), so "relevance" here means: among properties that already
    // match what was asked for, which ones are the better result? Subscription
    // tier is now one input among several instead of being the entire score —
    // verification, having real photos, freshness and genuine engagement all
    // count too, so a paid boost alone can't outrank a stronger listing.
    // Free-text queries match across nine fields of very different strength —
    // a hit on the project's own name means far more than the same word buried
    // in a description. Without this the two rank identically and ordering
    // falls back to subscription tier, which is exactly what a paid boost is
    // not supposed to decide. Scored (not filtered), so the result set is
    // unchanged — only its order improves.
    const searchTerm = typeof search === 'string' ? search.trim() : '';
    const str = (path) => ({ $convert: { input: `$${path}`, to: 'string', onError: '', onNull: '' } });
    const hit = (paths, regex) => ({ $or: paths.map((p) => ({ $regexMatch: { input: str(p), regex, options: 'i' } })) });
    const NAME_PATHS = ['propertyName', 'propertyTitle', 'title', 'rentDetails.societyName', 'buyDetails.societyName', 'dynamicData.projectName'];
    const PLACE_PATHS = ['address.area', 'address.locality', 'dynamicData.locality'];
    const scoreParts = [];

    if (searchTerm) {
      scoreParts.push(
        { $cond: [{ $regexMatch: { input: str('propertyName'), regex: escapeRegex(searchTerm), options: 'i' } }, 25, 0] },
        { $cond: [{ $regexMatch: { input: str('address.area'), regex: escapeRegex(searchTerm), options: 'i' } }, 20, 0] },
        { $cond: [{ $regexMatch: { input: str('address.city'), regex: escapeRegex(searchTerm), options: 'i' } }, 16, 0] },
        { $cond: [{ $regexMatch: { input: str('propertyType'), regex: escapeRegex(searchTerm), options: 'i' } }, 10, 0] },
        { $cond: [{ $regexMatch: { input: str('address.fullAddress'), regex: escapeRegex(searchTerm), options: 'i' } }, 6, 0] },
        // Weakest signal — a passing mention in prose.
        { $cond: [{ $regexMatch: { input: str('description'), regex: escapeRegex(searchTerm), options: 'i' } }, 3, 0] }
      );
      // Typo-corrected hit ("sarthk vila" → "Sarthak Villa") ranks just below an exact one.
      if (searchResolved?.fuzzy.length) {
        const fz = searchResolved.fuzzy.map(escapeRegex).join('|');
        scoreParts.push({ $cond: [hit(NAME_PATHS, fz), 20, { $cond: [hit(PLACE_PATHS, fz), 15, 0] }] });
      }
    }

    // Area chips that name a project / locality (not just the city everybody is
    // browsing): a listing named after the chip outranks one that merely sits in
    // that locality; a typo-corrected name ranks just below an exact one.
    const namedAreaTerms = areaTerms.filter((t) => !t.isCity && t.exact);
    if (namedAreaTerms.length) {
      const exactSrc = namedAreaTerms.map((t) => `(?:${t.exact})`).join('|');
      const fuzzySrc = namedAreaTerms.flatMap((t) => t.fuzzy).map(escapeRegex).join('|');
      scoreParts.push({
        $cond: [hit(NAME_PATHS, exactSrc), 25,
          fuzzySrc ? { $cond: [hit(NAME_PATHS, fuzzySrc), 20,
            { $cond: [hit(PLACE_PATHS, exactSrc), 15, { $cond: [hit(PLACE_PATHS, fuzzySrc), 12, 0] }] }] }
          : { $cond: [hit(PLACE_PATHS, exactSrc), 15, 0] }]
      });
    }

    // Asked configuration stated in the name (30) > structured data (20) > description only (5).
    if (bhkIntents.length) scoreParts.push(buildBhkScore(bhkIntents));

    const matchStrengthScore = scoreParts.length ? { $add: scoreParts } : 0;
    const hasRelevanceIntent = !!(searchTerm || namedAreaTerms.length || bhkIntents.length);

    pipeline.push({
      $addFields: {
        // Kept as its own field so search analytics (and anyone debugging a
        // ranking complaint) can see match strength separately from the
        // quality/monetisation half of the score.
        matchScore: matchStrengthScore,
        relevanceScore: {
          $add: [
            matchStrengthScore,
            // Subscription tier — capped at 60, deliberately below the ~80 a
            // property can earn from a strong free-text name/area match. That
            // keeps the doc's ordering (relevance, then subscription weight,
            // then verification/completeness/freshness/engagement) true even
            // for the RM tier (weight 100): an RM-boosted listing with only an
            // incidental description-text hit still can't outrank a listing
            // whose name or locality genuinely matches the search. On a pure
            // filter search (no free-text term — the common case, and the
            // doc's own worked example) matchStrengthScore is 0, so the cap
            // never interferes with tier ordering among equally-filtered
            // results: RM > Premium > Basic > unsubscribed still holds.
            { $min: [{ $multiply: [{ $ifNull: ['$rankingWeight', 0] }, 0.6] }, 60] },
            // Plan tier on top of the admin weight, so Premium beats Basic even
            // if both were given the same weight. Only decisive with a free-text
            // search; without one the sort below is tier-first anyway.
            { $multiply: [{ $ifNull: ['$tierRank', 0] }, 20] },
            { $cond: ['$isShowcased', 12, 0] }, // showcase entitlement — visibility, not an outrank-everything switch
            { $cond: [{ $eq: ['$isVerified', true] }, 15, 0] },
            { $cond: [{ $eq: ['$reraVerified', true] }, 5, 0] },
            { $cond: [{ $gt: [{ $size: { $ifNull: ['$propertyImages', []] } }, 0] }, 8, 0] },
            // Engagement, capped so a handful of stale enquiries can't dominate
            { $min: [{ $add: [
              { $multiply: [{ $ifNull: ['$enquiryCount', 0] }, 2] },
              { $ifNull: ['$views', 0] }
            ] }, 20] },
            // Freshness — linear decay from 10 to 0 over ~90 days
            { $max: [0, { $subtract: [
              10,
              { $divide: [{ $divide: [{ $subtract: [new Date(), { $ifNull: ['$createdAt', new Date()] }] }, 1000 * 60 * 60 * 24] }, 9] }
            ] }] }
          ]
        }
      }
    });

    // Filter by postedBy role accurately using populated user
    if (postedBy) {
      const postedByList = postedBy.split(',').map(p => p.trim().toLowerCase());
      const roleConditions = [];
      if (postedByList.includes('owner')) {
        roleConditions.push({ 'user.role': { $in: ['user', 'owner'] } });
        roleConditions.push({ 'user.role': { $exists: false } });
        roleConditions.push({ 'user.role': null });
      }
      if (postedByList.includes('broker') || postedByList.includes('dealer')) {
        roleConditions.push({ 'user.role': 'broker' });
      }
      if (postedByList.includes('builder')) {
        roleConditions.push({ 'user.role': 'builder' });
      }
      if (roleConditions.length > 0) {
        pipeline.push({ $match: { $or: roleConditions } });
      }
    }

    // 3. Lookup Room Types (For Price & Guest Capacity)
    // Use dynamic collection name for robustness
    const roomTypeCollection = RoomType.collection.name;

    pipeline.push({
      $lookup: {
        from: roomTypeCollection,
        localField: '_id',
        foreignField: 'propertyId',
        as: 'roomTypes'
      }
    });

    // Lookup Builder Project Details
    const builderProjectDetailsCollection = BuilderProjectDetails.collection.name;
    pipeline.push({
      $lookup: {
        from: builderProjectDetailsCollection,
        localField: '_id',
        foreignField: 'propertyId',
        as: 'builderProjectDetails'
      }
    }, {
      $unwind: {
        path: '$builderProjectDetails',
        preserveNullAndEmptyArrays: true
      }
    });

    // 4. Filter Active Room Types & Guest Capacity
    let roomFilter = { $eq: ['$$rt.isActive', true] };

    if (guests) {
      const guestCount = parseInt(guests);
      // Room must accommodate guests (base adults + children? simplified to maxAdults for now)
      // Usually users search by "2 adults", so check maxAdults
      roomFilter = {
        $and: [
          { $eq: ['$$rt.isActive', true] },
          { $gte: ['$$rt.maxAdults', guestCount] }
        ]
      };
    }

    pipeline.push({
      $addFields: {
        roomTypes: {
          $filter: {
            input: '$roomTypes',
            as: 'rt',
            cond: roomFilter
          }
        }
      }
    });

    // 5. Calculate Starting Price (Min Price of valid rooms)
    pipeline.push({
      $addFields: {
        startingPrice: {
          $convert: {
            input: {
              $cond: {
                if: { $gt: [{ $size: "$roomTypes" }, 0] },
                then: { $min: "$roomTypes.pricePerNight" },
                else: {
                  $ifNull: [
                    "$rentDetails.monthlyRent",
                    {
                      $ifNull: [
                        "$buyDetails.expectedPrice",
                        {
                          $ifNull: [
                            "$plotDetails.expectedPrice",
                            {
                              $ifNull: [
                                "$dynamicData.price",
                                {
                                  $ifNull: [
                                    "$dynamicData.expectedPrice",
                                    {
                                      $ifNull: [
                                        "$dynamicData.rent",
                                        {
                                          $ifNull: [
                                            "$dynamicData.monthlyRent",
                                            null
                                          ]
                                        }
                                      ]
                                    }
                                  ]
                                }
                              ]
                            }
                          ]
                        }
                      ]
                    }
                  ]
                }
              }
            },
            to: "double",
            onError: null,
            onNull: null
          }
        },
        startingArea: {
          $convert: {
            input: {
              $ifNull: [
                "$buyDetails.area.superBuiltUp",
                {
                  $ifNull: [
                    "$buyDetails.area.carpet",
                    {
                      $ifNull: [
                        "$plotDetails.plotArea",
                        {
                          $ifNull: [
                            "$dynamicData.carpetArea",
                            {
                              $ifNull: [
                                "$dynamicData.plotArea",
                                {
                                  $ifNull: [
                                    "$dynamicData.superArea",
                                    null
                                  ]
                                }
                              ]
                            }
                          ]
                        }
                      ]
                    }
                  ]
                }
              ]
            },
            to: "double",
            onError: null,
            onNull: null
          }
        },
        hasMatchingRooms: {
          $cond: {
            if: { $gt: [{ $size: "$roomTypes" }, 0] },
            then: true,
            else: {
              $cond: {
                if: {
                  $or: [
                    { $gt: ["$rentDetails.monthlyRent", null] },
                    { $gt: ["$buyDetails.expectedPrice", null] },
                    { $gt: ["$plotDetails.expectedPrice", null] },
                    { $gt: ["$dynamicData.price", null] },
                    { $gt: ["$dynamicData.expectedPrice", null] },
                    { $gt: ["$dynamicData.rent", null] },
                    { $gt: ["$dynamicData.monthlyRent", null] }
                  ]
                },
                then: true,
                else: false
              }
            }
          }
        }
      }
    });

    // Calculate Price Per Sq.Ft.
    pipeline.push({
      $addFields: {
        pricePerSqft: {
          $cond: {
            if: { $and: [{ $gt: ["$startingArea", 0] }, { $gt: ["$startingPrice", 0] }] },
            then: { $divide: ["$startingPrice", "$startingArea"] },
            else: null
          }
        }
      }
    });

    // 6. Filter by Price Range
    const priceMatch = {};

    // Only require rooms if filtering by price or guests
    if (minPrice || maxPrice || guests) {
      priceMatch.hasMatchingRooms = true;
    }

    if (minPrice) {
      priceMatch.startingPrice = { ...priceMatch.startingPrice, $gte: parseInt(minPrice) };
    }
    if (maxPrice) {
      priceMatch.startingPrice = { ...priceMatch.startingPrice, ...(priceMatch.startingPrice || {}), $lte: parseInt(maxPrice) };
    }

    if (Object.keys(priceMatch).length > 0) {
      pipeline.push({ $match: priceMatch });
    }

    // 7. Sorting
    // Default ordering is plan-tier first (Premium > Basic > Free), then
    // relevance. With a free-text search, relevance leads instead — a listing
    // whose name/locality actually matches must not be buried under a paid one
    // — and tier still counts via its share of relevanceScore.
    const defaultSort = hasRelevanceIntent
      ? { relevanceScore: -1, tierRank: -1, createdAt: -1 }
      : { tierRank: -1, relevanceScore: -1, createdAt: -1 };
    let sortStage = defaultSort;
    if (sort) {
      if (sort === 'relevance') sortStage = defaultSort;
      if (sort === 'newest') sortStage = { createdAt: -1, relevanceScore: -1 };
      if (sort === 'price_low' || sort === 'priceAsc') sortStage = { startingPrice: 1, relevanceScore: -1 };
      if (sort === 'price_high' || sort === 'priceDesc') sortStage = { startingPrice: -1, relevanceScore: -1 };
      if (sort === 'rating') sortStage = { avgRating: -1, relevanceScore: -1 };
      if (sort === 'distance' && lat && lng) sortStage = { distance: 1, relevanceScore: -1 };

      // Sort by calculated price per sqft
      if (sort === 'pricePerSqftAsc') sortStage = { pricePerSqft: 1, relevanceScore: -1 };
      if (sort === 'pricePerSqftDesc') sortStage = { pricePerSqft: -1, relevanceScore: -1 };
    }

    pipeline.push({ $sort: sortStage });

    // Pagination is opt-in via ?page= — every existing caller that omits it
    // keeps getting the plain array response exactly as before (dozens of
    // call sites across the app rely on that shape), so this can't regress
    // anything that doesn't ask for it. Callers that do pass ?page= get a
    // real paginated envelope with a total count instead of an ever-growing
    // ?limit= dump.
    const requestedPage = parseInt(req.query.page, 10);
    const requestedLimit = parseInt(req.query.limit, 10);

    if (Number.isFinite(requestedPage) && requestedPage > 0) {
      const pageSize = (Number.isFinite(requestedLimit) && requestedLimit > 0) ? requestedLimit : 20;
      const skip = (requestedPage - 1) * pageSize;

      pipeline.push({
        $facet: {
          properties: [{ $skip: skip }, { $limit: pageSize }],
          totalCount: [{ $count: 'count' }]
        }
      });

      const [result] = await Property.aggregate(pipeline);
      const total = result?.totalCount?.[0]?.count || 0;

      // Fire-and-forget: never awaited, so instrumentation can't slow or
      // break the search.
      recordSearch(req, { resultsCount: total });

      // Nothing matched — offer broader searches that actually have inventory
      // instead of a dead end. Only computed on the empty path, so the normal
      // case pays nothing for it.
      const alternatives = total === 0
        ? await buildZeroResultAlternatives({ ...req.query, areas, bhkType, search })
        : [];

      return res.json({
        success: true,
        properties: result?.properties || [],
        total,
        page: requestedPage,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
        ...(total === 0 ? { alternatives } : {})
      });
    }

    // Honour ?limit= when supplied without ?page= (legacy behaviour) — this
    // endpoint previously ignored it entirely and always returned every
    // matching property, so callers passing limit=1000 were really
    // downloading the whole table.
    if (Number.isFinite(requestedLimit) && requestedLimit > 0) {
      pipeline.push({ $limit: requestedLimit });
    }

    // Execute
    const list = await Property.aggregate(pipeline);
    recordSearch(req, { resultsCount: list.length });
    res.json(list);

  } catch (e) {
    console.error("Error in getPublicProperties:", e);
    res.status(500).json({ message: e.message });
  }
};

export const getMyProperties = async (req, res) => {
  try {
    // Drafts ARE included: "My Listings" is where a lister resumes unfinished
    // work, so hiding drafts here made them unreachable once the wizard's
    // localStorage copy was gone.
    const query = { userId: req.user._id };

    if (req.query.status) {
      const requested = String(req.query.status).toLowerCase();
      if (['draft', 'pending', 'approved', 'rejected'].includes(requested)) {
        query.status = requested;
      }
    }
    if (req.query.type) {
      query.propertyType = String(req.query.type).toLowerCase();
    }
    const properties = await Property.find(query).populate('builderProjectDetails').sort({ createdAt: -1 });
    res.json({ success: true, properties });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
};

/**
 * Properties similar to the one being viewed.
 *
 * @route GET /api/properties/:id/similar
 *
 * Ranked on the signals a buyer actually compares — same locality, same type,
 * same configuration, comparable price — rather than "newest in the same city",
 * so the strip under a listing shows genuine alternatives.
 */
export const getSimilarProperties = async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 8, 20);
    // The page this is called from may be on a slug URL now, not just /id.
    const lookup = mongoose.isValidObjectId(req.params.id) ? { _id: req.params.id } : { slug: req.params.id };
    const source = await Property.findOne(lookup).lean();
    if (!source) return res.status(404).json({ success: false, message: 'Property not found' });

    const city = source.address?.city;
    const basePrice = source.priceRange?.min || source.startingPrice || 0;

    const pipeline = [
      {
        $match: {
          _id: { $ne: source._id },
          status: 'approved',
          isLive: true,
          // Keep the candidate pool meaningful: same city, or same type
          // elsewhere. Comparing a Bengaluru flat to a Noida plot is noise.
          ...(city
            ? { $or: [{ 'address.city': city }, { propertyType: source.propertyType }] }
            : { propertyType: source.propertyType })
        }
      },
      {
        $addFields: {
          similarityScore: {
            $add: [
              { $cond: [{ $eq: ['$address.city', city] }, 25, 0] },
              { $cond: [{ $eq: ['$address.area', source.address?.area] }, 20, 0] },
              { $cond: [{ $eq: ['$propertyType', source.propertyType] }, 20, 0] },
              { $cond: [{ $eq: ['$transactionType', source.transactionType] }, 10, 0] },
              // Price proximity: full marks within 15%, tapering to 0 by 50%.
              basePrice > 0
                ? {
                    $let: {
                      vars: {
                        diff: {
                          $abs: {
                            $divide: [
                              { $subtract: [{ $ifNull: ['$priceRange.min', basePrice] }, basePrice] },
                              basePrice
                            ]
                          }
                        }
                      },
                      in: {
                        $cond: [
                          { $lte: ['$$diff', 0.15] }, 25,
                          { $cond: [{ $lte: ['$$diff', 0.5] }, 12, 0] }
                        ]
                      }
                    }
                  }
                : 0,
              { $cond: [{ $eq: ['$isVerified', true] }, 5, 0] }
            ]
          }
        }
      },
      { $sort: { similarityScore: -1, createdAt: -1 } },
      { $limit: limit },
      // Same privacy rule as public search — never widen what a listing exposes.
      { $project: { userId: 0, contactNumber: 0, documents: 0 } }
    ];

    const properties = await Property.aggregate(pipeline);
    res.json({ success: true, properties });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

/**
 * Attributes a click/enquiry to the session's latest search.
 * @route POST /api/properties/:id/search-outcome
 */
export const trackSearchOutcome = async (req, res) => {
  try {
    const { sessionId, kind } = req.body || {};
    recordSearchOutcome(sessionId, req.params.id, kind === 'enquiry' ? 'enquiry' : 'click');
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

/**
 * Search analytics for the admin dashboard.
 * @route GET /api/properties/admin/search-analytics
 */
export const getSearchAnalyticsReport = async (req, res) => {
  try {
    const days = Math.min(parseInt(req.query.days, 10) || 30, 365);
    const limit = Math.min(parseInt(req.query.limit, 10) || 10, 50);
    res.json({ success: true, analytics: await getSearchAnalytics({ days, limit }) });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

/**
 * Cities GetRightHome is currently operating in, ranked by live inventory and operating hubs.
 *
 * @route GET /api/properties/popular-cities
 */
export const getPopularCities = async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 12, 30);

    // With a search tab, only cities that have listings of that kind (no hubs).
    const { tab, transactionType, propertyCategory } = req.query;
    const tabFilter = buildTabFilter(tab, transactionType, propertyCategory);
    const listedOnly = Object.keys(tabFilter).length > 0;

    const rows = await Property.aggregate([
      { $match: listedOnly ? { $and: [{ status: 'approved', isLive: true }, tabFilter] } : { status: 'approved', isLive: true } },
      { $project: { city: { $trim: { input: { $ifNull: ['$address.city', ''] } } } } },
      { $match: { city: { $ne: '' } } },
      // Group case-insensitively
      { $group: { _id: { $toLower: '$city' }, city: { $first: '$city' }, count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } }
    ]);

    const liveCityMap = new Map();
    rows.forEach((r) => {
      const formatted = titleCaseCity(r.city);
      liveCityMap.set(formatted.toLowerCase(), { city: formatted, count: r.count });
    });

    const operatingCities = [
      { city: 'Noida', state: 'Uttar Pradesh', isPopular: true },
      { city: 'Delhi', state: 'Delhi', isPopular: true },
      { city: 'Indore', state: 'Madhya Pradesh', isPopular: true },
      { city: 'Mumbai', state: 'Maharashtra', isPopular: true },
      { city: 'Hyderabad', state: 'Telangana', isPopular: true },
      { city: 'Bengaluru', state: 'Karnataka', isPopular: true },
      { city: 'Pune', state: 'Maharashtra', isPopular: true },
      { city: 'Gurgaon', state: 'Haryana', isPopular: true },
      { city: 'Delhi NCR', state: 'Delhi NCR', isPopular: true },
      { city: 'Ahmedabad', state: 'Gujarat', isPopular: true },
      { city: 'Kolkata', state: 'West Bengal', isPopular: true },
      { city: 'Chennai', state: 'Tamil Nadu', isPopular: true },
      { city: 'Jaipur', state: 'Rajasthan', isPopular: true },
      { city: 'Lucknow', state: 'Uttar Pradesh', isPopular: true },
      { city: 'Chandigarh', state: 'Punjab', isPopular: true },
      { city: 'Bhopal', state: 'Madhya Pradesh', isPopular: true },
      { city: 'Surat', state: 'Gujarat', isPopular: true },
      { city: 'Patna', state: 'Bihar', isPopular: true },
      { city: 'Nagpur', state: 'Maharashtra', isPopular: true },
      { city: 'Goa', state: 'Goa', isPopular: true },
      { city: 'Kochi', state: 'Kerala', isPopular: true },
      { city: 'Visakhapatnam', state: 'Andhra Pradesh', isPopular: true },
      { city: 'Coimbatore', state: 'Tamil Nadu', isPopular: true },
      { city: 'Anantapur', state: 'Andhra Pradesh', isPopular: true }
    ];

    const resultCities = [];
    const seen = new Set();

    // 1. First add cities with active listings
    for (const [key, val] of liveCityMap.entries()) {
      const matchHub = operatingCities.find((c) => c.city.toLowerCase() === key || key.includes(c.city.toLowerCase()));
      resultCities.push({
        city: val.city,
        state: matchHub?.state || '',
        count: val.count,
        isActive: true,
        isPopular: true
      });
      seen.add(val.city.toLowerCase());
    }

    // 2. Add other operating hubs
    for (const hub of listedOnly ? [] : operatingCities) {
      if (!seen.has(hub.city.toLowerCase())) {
        resultCities.push({
          city: hub.city,
          state: hub.state,
          count: 0,
          isActive: true,
          isPopular: hub.isPopular
        });
        seen.add(hub.city.toLowerCase());
      }
    }

    res.json({
      success: true,
      cities: resultCities.slice(0, limit)
    });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

/**
 * Popular areas in a selected city, dynamically generated from live inventory & curated localities.
 *
 * @route GET /api/properties/popular-areas?city=Bengaluru
 */
export const getPopularAreas = async (req, res) => {
  try {
    const rawCity = String(req.query.city || '').trim();
    if (!rawCity) {
      return res.status(400).json({ success: false, message: 'City parameter is required' });
    }

    const cityRegex = safeRegex(rawCity, { exact: false });

    // A search tab (buy / rent / pg / commercial / plots) narrows this to areas that
    // have listings of that kind, and drops the curated extras below — callers that
    // pass one only want places that really lead to results.
    const { tab, transactionType, propertyCategory } = req.query;
    const tabFilter = buildTabFilter(tab, transactionType, propertyCategory);
    const listedOnly = Object.keys(tabFilter).length > 0;

    const matchClauses = [
      { status: 'approved', isLive: true },
      {
        $or: [
          { 'address.city': cityRegex },
          { 'address.district': cityRegex },
          { 'address.fullAddress': cityRegex }
        ]
      }
    ];
    if (listedOnly) matchClauses.push(tabFilter);

    // 1. Fetch distinct areas from active properties in this city
    const propertyAreas = await Property.aggregate([
      { $match: { $and: matchClauses } },
      {
        $project: {
          area: {
            $trim: {
              input: {
                $ifNull: ['$address.area', { $ifNull: ['$address.locality', { $ifNull: ['$dynamicData.locality', ''] }] }]
              }
            }
          }
        }
      },
      { $match: { area: { $ne: '' } } },
      { $group: { _id: { $toLower: '$area' }, area: { $first: '$area' }, count: { $sum: 1 } } },
      { $sort: { count: -1 } }
    ]);

    const areaMap = new Map();
    propertyAreas.forEach((pa) => {
      const cleanName = titleCaseCity(pa.area);
      areaMap.set(cleanName.toLowerCase(), { name: cleanName, count: pa.count });
    });

    // 2. Curated Popular Localities dictionary for top Indian cities
    const CURATED_CITY_AREAS = {
      bengaluru: ['Whitefield', 'Marathahalli', 'HSR Layout', 'Electronic City', 'Indiranagar', 'Koramangala', 'Bellandur', 'Sarjapur Road', 'Hebbal', 'Yelahanka', 'BTM Layout', 'Bannerghatta Road', 'Jayanagar', 'Rajajinagar', 'Devanahalli', 'Thanisandra', 'Varthur', 'Kanakapura Road'],
      bangalore: ['Whitefield', 'Marathahalli', 'HSR Layout', 'Electronic City', 'Indiranagar', 'Koramangala', 'Bellandur', 'Sarjapur Road', 'Hebbal', 'Yelahanka', 'BTM Layout', 'Bannerghatta Road', 'Jayanagar', 'Rajajinagar', 'Devanahalli', 'Thanisandra', 'Varthur', 'Kanakapura Road'],
      hyderabad: ['Gachibowli', 'Hitec City', 'Madhapur', 'Kondapur', 'Kukatpally', 'Banjara Hills', 'Jubilee Hills', 'Manikonda', 'Miyapur', 'Nallagandla', 'Tellapur', 'Kokapet', 'Financial District', 'Begumpet', 'Ameerpet', 'Secunderabad'],
      mumbai: ['Andheri West', 'Andheri East', 'Bandra West', 'Powai', 'Thane West', 'Navi Mumbai', 'Borivali West', 'Goregaon West', 'Worli', 'Malad West', 'Kandivali West', 'Juhu', 'Dadar', 'Chembur', 'Ghatkopar'],
      pune: ['Hinjewadi', 'Wakad', 'Baner', 'Kharadi', 'Viman Nagar', 'Kothrud', 'Aundh', 'Hadapsar', 'Bavdhan', 'Pimple Saudagar', 'Magarpatta', 'Ravet', 'Kalyani Nagar', 'Balewadi'],
      'delhi ncr': ['Gurgaon Sector 56', 'Golf Course Road', 'Cyber City', 'Noida Sector 62', 'Noida Sector 150', 'Greater Noida West', 'Dwarka', 'South Delhi', 'Vasant Kunj', 'Saket', 'Rohini', 'Indirapuram'],
      delhi: ['Dwarka', 'South Delhi', 'Vasant Kunj', 'Saket', 'Rohini', 'Hauz Khas', 'Janakpuri', 'Pitampura', 'Lajpat Nagar', 'Connaught Place'],
      gurgaon: ['Golf Course Road', 'Cyber City', 'Sector 56', 'Sohna Road', 'DLF Phase 5', 'Golf Course Extension', 'Sector 57', 'Sector 82'],
      noida: ['Sector 62', 'Sector 150', 'Sector 137', 'Greater Noida West', 'Sector 75', 'Sector 18', 'Sector 76'],
      chennai: ['OMR', 'Velachery', 'Anna Nagar', 'Adyar', 'T Nagar', 'Porur', 'Guindy', 'Medavakkam', 'Perungudi', 'Thoraipakkam', 'Sholinganallur'],
      kolkata: ['New Town', 'Salt Lake', 'Rajarhat', 'Ballygunge', 'Alipore', 'Garia', 'EM Bypass', 'Dum Dum', 'Behala', 'Tollygunge'],
      ahmedabad: ['SG Highway', 'Bopal', 'Satellite', 'Prahlad Nagar', 'Vastrapur', 'Bodakdev', 'Gota', 'Thaltej', 'Shela', 'Chandkheda'],
      anantapur: ['Court Road', 'Kovur Nagar', 'Sai Nagar', 'Rudrampeta', 'RTC Bus Stand', 'Housing Board Colony', 'Somnath Nagar', 'Tarakarama Nagar', 'Shirdi Sai Nagar', 'Collector Office Road', 'Subhash Road', 'Gooty Road'],
      indore: ['Vijay Nagar', 'Super Corridor', 'AB Road', 'Palasia', 'Bicholi Mardana', 'Rau', 'Nipania', 'Mahalaxmi Nagar', 'Scheme 78'],
      jaipur: ['Vaishali Nagar', 'Mansarovar', 'Jagatpura', 'Malviya Nagar', 'Tonk Road', 'C Scheme', 'Ajmer Road', 'Raja Park'],
      kochi: ['Kakkanad', 'Edappally', 'Marine Drive', 'Kaloor', 'Palarivattom', 'Vyttila', 'Aluva', 'Panampilly Nagar', 'Tripunithura'],
      chandigarh: ['Sector 17', 'Sector 35', 'Sector 22', 'Zirakpur', 'Mohali Sector 70', 'Panchkula Sector 20', 'New Chandigarh']
    };

    const normCity = rawCity.toLowerCase().trim();
    const curatedList = listedOnly ? [] : (CURATED_CITY_AREAS[normCity] || []);

    const finalAreas = [];
    const seenAreas = new Set();

    // Add areas with listings first
    for (const [key, val] of areaMap.entries()) {
      finalAreas.push({
        name: val.name,
        count: val.count,
        isPopular: true
      });
      seenAreas.add(key);
    }

    // Add curated popular localities for this city
    for (const area of curatedList) {
      if (!seenAreas.has(area.toLowerCase())) {
        finalAreas.push({
          name: area,
          count: 0,
          isPopular: true
        });
        seenAreas.add(area.toLowerCase());
      }
    }

    res.json({
      success: true,
      city: titleCaseCity(rawCity),
      areas: finalAreas
    });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

/**
 * Autocomplete suggestions built from live inventory.
 *
 * @route GET /api/properties/suggestions?q=2bhk villa
 *
 * Returns portal-style phrases ("2 BHK Villa in Indore") that are guaranteed
 * to have matching listings behind them, plus the search URL to open. Cities
 * and property types are entered free-hand, so identical values are grouped on
 * a normalised key before a suggestion is built — otherwise "Indore",
 * "INDORE " and "indore" would each produce their own entry.
 */
// Every listing belongs to exactly one search tab. Tabs are tried in TAB_ORDER
// and each one excludes every tab before it, so a commercial plot shows under
// Commercial only, a PG never leaks into Rent, a plot never into Buy, etc.
// Both listing shapes are covered: the form flow (transactionType "Sell" /
// "Rent / Lease" + propertyCategory) and older ones whose propertyType is
// itself "buy" / "rent" / "pg" / "plot".
const TAB_MATCH = {
  commercial: {
    $or: [
      { propertyCategory: /^Commercial$/i },
      { propertyType: /office|retail|shop|commercial|co-working|warehouse|industrial|showroom/i }
    ]
  },
  plots: {
    $or: [
      { propertyType: /plot|land/i },
      { propertyCategory: /plot|land/i },
      { 'buyDetails.subType': /plot|land/i }
    ]
  },
  pg: {
    $or: [
      { transactionType: /PG|Paying Guest/i },
      { propertyType: /pg|hostel|co-living|paying guest/i }
    ]
  },
  rent: {
    $or: [
      { transactionType: /Rent|Lease/i },
      { propertyType: /^rent$/i }
    ]
  },
  buy: {
    $or: [
      { transactionType: /Sell|Buy/i },
      // no transactionType (null also matches a missing field): a sale, unless it is a stay
      { $and: [{ transactionType: { $in: [null, ''] } }, { propertyType: { $not: /hotel|resort|homestay|tent/i } }] }
    ]
  }
};
const TAB_ORDER = ['commercial', 'plots', 'pg', 'rent', 'buy'];
// Combined tabs of the mobile search sheet: listings of any member tab.
const TAB_GROUPS = {
  'buy-plots': ['buy', 'plots'],
  'rent-pg': ['rent', 'pg']
};

const resolveTab = (tab, transactionType, propertyCategory) => {
  const normTab = String(tab || '').trim().toLowerCase();
  const normTxn = String(transactionType || '').trim().toLowerCase();
  const normCat = String(propertyCategory || '').trim().toLowerCase();
  if (TAB_GROUPS[normTab]) return normTab;
  if (normTab === 'plots' || normTab === 'plot' || normCat.includes('plot') || normCat.includes('land')) return 'plots';
  if (normTab === 'commercial' || normCat === 'commercial') return 'commercial';
  if (normTab === 'pg' || normTxn === 'pg' || normCat === 'pg') return 'pg';
  if (normTab === 'rent' || normTxn === 'rent' || normTxn === 'lease') return 'rent';
  if (normTab === 'buy' || normTxn === 'sell' || normTxn === 'buy') return 'buy';
  return '';
};

export const buildTabFilter = (tab, transactionType, propertyCategory) => {
  const key = resolveTab(tab, transactionType, propertyCategory);
  if (!key) return {};
  if (TAB_GROUPS[key]) return { $or: TAB_GROUPS[key].map((k) => buildTabFilter(k)) };
  const earlier = TAB_ORDER.slice(0, TAB_ORDER.indexOf(key)).map((k) => TAB_MATCH[k]);
  return earlier.length ? { $and: [TAB_MATCH[key], { $nor: earlier }] } : TAB_MATCH[key];
};

/**
 * Place suggestions for the search box (cities and localities that really have
 * listings), like a portal's "Vijay Nagar, Indore - Locality" rows.
 */
export const getLocationSuggestions = async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const limit = Math.min(parseInt(req.query.limit, 10) || 10, 20);
    if (q.length < 1) return res.json({ success: true, suggestions: [] });
    const rx = safeRegex(q, { exact: false });
    const homeCity = String(req.query.city || '').trim();
    const { tab, transactionType, propertyCategory } = req.query;
    const tabFilter = buildTabFilter(tab, transactionType, propertyCategory);

    const rowClauses = [{ status: 'approved', isLive: true }];
    if (tabFilter && Object.keys(tabFilter).length > 0) rowClauses.push(tabFilter);
    const rowMatch = rowClauses.length === 1 ? rowClauses[0] : { $and: rowClauses };

    const rows = await Property.aggregate([
      { $match: rowMatch },
      {
        $project: {
          city: { $trim: { input: { $ifNull: ['$address.city', ''] } } },
          area: {
            $trim: {
              input: { $ifNull: ['$address.area', { $ifNull: ['$address.locality', { $ifNull: ['$dynamicData.locality', ''] }] }] }
            }
          }
        }
      },
      { $match: { $or: [{ city: rx }, { area: rx }] } },
      { $group: { _id: { city: { $toLower: '$city' }, area: { $toLower: '$area' } }, city: { $first: '$city' }, area: { $first: '$area' }, count: { $sum: 1 } } },
      { $limit: 300 }
    ]);

    const lower = q.toLowerCase();
    const cities = new Map();
    const places = [];
    rows.forEach((r) => {
      const city = titleCaseCity(r.city);
      if (city && city.toLowerCase().includes(lower)) {
        cities.set(city, (cities.get(city) || 0) + r.count);
      }
      const area = titleCaseCity(r.area);
      if (area && area.toLowerCase() !== city.toLowerCase() && area.toLowerCase().includes(lower)) {
        places.push({ type: 'Locality', name: area, city, label: city ? `${area}, ${city}` : area, count: r.count });
      }
    });
    // Detect a BHK in any spelling ("2bhk", "2 bhkk", "two bhk", "2 & 3 bhk").
    const qBhk = extractBhkIntents(q).bhks;
    const bhkFilter = qBhk.length ? bhkCombinedRegex(qBhk) : null;

    // Detect property types, e.g. "villa", "apartment", "flat", "plot", "house", "pg", "commercial"
    const typeMatch = q.match(/\b(villa|apartment|flat|builder\s*floor|plot|farm\s*house|pg|hostel|office|retail)\b/i);
    const typeFilter = typeMatch ? new RegExp(typeMatch[1], 'i') : null;

    // Projects / buildings by name. Repeated letters are forgiven so "appartment" finds "Apartment".
    const loose = Array.from(q.replace(/[^a-zA-Z0-9 ]/g, '').replace(/(.)\1+/gi, '$1'))
      .map((ch) => (ch === ' ' ? '\\s+' : `${ch}+`)).join('');
    let projects = [];
    if (loose.length >= 2 || bhkFilter || typeFilter) {
      const prx = loose.length >= 2 ? new RegExp(loose, 'i') : null;
      const conds = [];
      if (prx) {
        conds.push(
          { propertyName: prx },
          { propertyTitle: prx },
          { title: prx },
          { 'rentDetails.societyName': prx },
          { 'buyDetails.societyName': prx }
        );
      }
      if (bhkFilter) {
        conds.push(
          { 'dynamicData.bhkType': bhkFilter },
          { 'dynamicData.bhk': bhkFilter },
          { 'buyDetails.bhkType': bhkFilter },
          { 'buyDetails.type': bhkFilter },
          { 'rentDetails.type': bhkFilter },
          { propertyName: bhkFilter },
          { propertyTitle: bhkFilter }
        );
      }
      if (typeFilter) {
        conds.push({ propertyType: typeFilter });
      }

      const nameMatch = conds.length > 0 ? { $or: conds } : {};
      const pick = 'propertyName propertyTitle title address.area address.locality address.city rentDetails.societyName buyDetails.societyName dynamicData.bhkType buyDetails.bhkType rentDetails.type';

      const buildQuery = (cityCondition = null) => {
        const andList = [{ status: 'approved', isLive: true }];
        if (cityCondition) andList.push(cityCondition);
        if (tabFilter && Object.keys(tabFilter).length > 0) andList.push(tabFilter);
        if (nameMatch && Object.keys(nameMatch).length > 0) andList.push(nameMatch);
        return andList.length === 1 ? andList[0] : { $and: andList };
      };

      // The user's own city first.
      let mine = [];
      if (homeCity) {
        mine = await Property.find(
          buildQuery({ 'address.city': safeRegex(homeCity, { exact: false }) })
        ).select(pick).limit(limit).lean();
      }

      let others = [];
      // If homeCity is not set OR homeCity had zero matches (e.g. user searched for Bengaluru, Bhopal, etc.):
      if (!homeCity || mine.length === 0) {
        others = await Property.find(
          buildQuery(homeCity ? { 'address.city': { $not: safeRegex(homeCity, { exact: false }) } } : null)
        ).select(pick).limit(limit).lean();
      }

      const props = [...mine, ...others];
      const seenP = new Set();
      props.forEach((p) => {
        const nm = String(
          p.propertyName ||
          p.propertyTitle ||
          p.title ||
          p.rentDetails?.societyName ||
          p.buyDetails?.societyName ||
          'Property'
        ).trim();
        const area = titleCaseCity(p.address?.locality || p.address?.area || '');
        const city = titleCaseCity(p.address?.city || '');
        const where = [area, city].filter(Boolean).join(', ');
        const key = `${nm.toLowerCase()}|${where.toLowerCase()}`;
        if (!nm || seenP.has(key)) return;
        seenP.add(key);
        projects.push({
          type: 'Project',
          name: nm,
          city: p.address?.city || '',
          label: where ? `${nm}, ${where}` : nm,
          count: 1
        });
      });
    }
    const list = [
      ...[...cities.entries()].map(([name, count]) => ({ type: 'City', name, city: name, label: name, count })),
      ...places,
      ...projects.slice(0, 25)
    ];
    const isMyCity = (x) => (homeCity && (x.city || '').toLowerCase() === homeCity.toLowerCase() ? 0 : 1);
    const cleanQ = lower.replace(/\s+/g, '');
    const rank = (x) => {
      const nm = (x.name || '').toLowerCase();
      const cleanNm = nm.replace(/\s+/g, '');
      if (nm === lower || cleanNm === cleanQ) return 0;
      if (nm.startsWith(lower) || cleanNm.startsWith(cleanQ)) return 1;
      if (nm.includes(lower) || cleanNm.includes(cleanQ)) return 2;
      return 3;
    };
    list.sort((a, b) => isMyCity(a) - isMyCity(b) || rank(a) - rank(b) || b.count - a.count);
    res.json({ success: true, suggestions: list.slice(0, limit) });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

/**
 * Search-sheet autocomplete that suggests listings only — never a bare city or
 * locality. Every row is one approved, live property of the requested tab whose
 * name, society, area or city has a word starting with what was typed.
 *
 * @route GET /api/properties/listing-suggestions?q=g&tab=rent
 */
/**
 * Locality / city rows for the search sheet: places whose name matches the typed
 * text and that have live listings under `clauses` (tab + BHK). Up to 3 cities
 * and 5 localities, the user's own city first, then names starting with the text.
 */
const placeSuggestions = async (clauses, textRx, homeCity, lower) => {
  const trimmed = (expr) => ({ $trim: { input: { $convert: { input: expr, to: 'string', onError: '', onNull: '' } } } });
  const firstSet = (...paths) => paths.reduceRight((acc, p) => ({
    $cond: [{ $gt: [{ $strLenCP: trimmed(`$${p}`) }, 0] }, trimmed(`$${p}`), acc]
  }), '');
  const rows = await Property.aggregate([
    { $match: { $and: clauses } },
    {
      $project: {
        city: firstSet('address.city', 'dynamicData.city'),
        area: firstSet('address.area', 'address.locality', 'dynamicData.locality')
      }
    },
    { $match: { $or: [{ city: textRx }, { area: textRx }] } },
    {
      $group: {
        _id: { city: { $toLower: '$city' }, area: { $toLower: '$area' } },
        city: { $first: '$city' },
        area: { $first: '$area' },
        count: { $sum: 1 }
      }
    },
    { $limit: 500 }
  ]);

  const cities = new Map();
  const localities = new Map();
  rows.forEach((r) => {
    const city = titleCaseCity(r.city);
    const area = titleCaseCity(r.area);
    if (city && textRx.test(city)) {
      const k = city.toLowerCase();
      const prev = cities.get(k);
      cities.set(k, { kind: 'city', name: city, city, count: (prev?.count || 0) + r.count });
    }
    if (area && area.toLowerCase() !== city.toLowerCase() && textRx.test(area)) {
      const k = `${area.toLowerCase()}|${city.toLowerCase()}`;
      const prev = localities.get(k);
      localities.set(k, { kind: 'locality', name: area, city, count: (prev?.count || 0) + r.count });
    }
  });

  const order = (a, b) => {
    const home = (p) => (homeCity && p.city.toLowerCase().includes(homeCity) ? 0 : 1);
    const starts = (p) => (lower && p.name.toLowerCase().startsWith(lower) ? 0 : 1);
    return home(a) - home(b) || starts(a) - starts(b) || b.count - a.count || a.name.localeCompare(b.name);
  };
  return [
    ...[...cities.values()].sort(order).slice(0, 3),
    ...[...localities.values()].sort(order).slice(0, 5)
  ];
};

export const getListingSuggestions = async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const limit = Math.min(parseInt(req.query.limit, 10) || 12, 25);
    if (!q) return res.json({ success: true, suggestions: [] });
    const homeCity = String(req.query.city || '').trim().toLowerCase();
    const { tab, transactionType, propertyCategory } = req.query;
    const tabFilter = buildTabFilter(tab, transactionType, propertyCategory);

    // "2bhkk sarthak" → configuration 2 BHK + name text "sarthak".
    const { bhks: bhkIntents, rest } = extractBhkIntents(q);
    const text = rest.replace(/^(in|at|near|for)\s+/i, '').replace(/\s+(in|at|near|for)$/i, '').trim();

    const fields = ['propertyName', 'propertyTitle', 'title', 'rentDetails.societyName', 'buyDetails.societyName',
      'address.area', 'address.locality', 'dynamicData.locality', 'address.city', 'dynamicData.city'];
    // Word-start match: "g" finds "Green Valley" and "Gachibowli", not "Begumpet".
    // Doubled letters / spacing are forgiven ("sarthak vila" finds "Sarthak Villa").
    const loose = text ? looseSource(text) : '';
    const wordStart = text ? new RegExp(`(^|[^a-z0-9])(?:${escapeRegex(text)}|${loose || escapeRegex(text)})`, 'i') : null;

    const baseClauses = [{ status: 'approved', isLive: true }];
    if (Object.keys(tabFilter).length > 0) baseClauses.push(tabFilter);
    if (bhkIntents.length) baseClauses.push(buildBhkMatch(bhkIntents, [], { includeDescription: false }));

    const select = 'propertyName propertyTitle title slug propertyType transactionType rentDetails.societyName buyDetails.societyName rentDetails.type buyDetails.bhkType buyDetails.type dynamicData.bhkType dynamicData.bhk dynamicData.bedrooms dynamicData.villaTypes unitConfigurations.unitType unitConfigurations.villaType dynamicData.unitConfigurations.unitType dynamicData.villaConfigurations.villaType dynamicData.locality dynamicData.city address.area address.locality address.city createdAt';
    const findRows = (textMatch) => Property.find({ $and: textMatch ? [...baseClauses, textMatch] : baseClauses })
      .select(select)
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    let rows = await findRows(wordStart ? { $or: fields.map((f) => ({ [f]: wordStart })) } : null);

    // Nothing for the text as typed → try the stored names it's probably a typo of.
    let fuzzyRx = null;
    if (!rows.length && text) {
      const resolved = await resolveTerm(text);
      if (resolved.fuzzy.length) {
        fuzzyRx = new RegExp(resolved.fuzzy.map(escapeRegex).join('|'), 'i');
        rows = await findRows({ $or: fields.map((f) => ({ [f]: fuzzyRx })) });
      }
    }

    const lower = text.toLowerCase();
    const bhkRx = bhkIntents.length ? bhkCombinedRegex(bhkIntents) : null;
    const suggestions = rows.map((p) => {
      const society = p.rentDetails?.societyName || p.buyDetails?.societyName || '';
      const type = displayPropertyType(p.propertyType);
      const configs = collectListingBhks(p);
      const bhk = configs.length ? `${configs.map((c) => c.replace(/ BHK$/, '')).join(', ')} BHK` : displayBhk(p.dynamicData?.bhkType || p.buyDetails?.bhkType || p.rentDetails?.type);
      const name = String(p.propertyName || p.propertyTitle || p.title || society || [bhk, type].filter(Boolean).join(' ') || 'Property').trim();
      const area = titleCaseCity(p.address?.area || p.address?.locality || p.dynamicData?.locality || '');
      const city = titleCaseCity(p.address?.city || p.dynamicData?.city || '');
      const where = [area, city].filter((v, i, a) => v && a.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === i).join(', ');
      // A hit on the listing's own name beats one on its address; a typo-corrected
      // name ranks below a real one. With only a BHK typed, listings that state it
      // in their name ("Sarthak Villa – 2 & 3 BHK") come first.
      const nm = name.toLowerCase();
      let rank;
      if (text) {
        rank = nm.startsWith(lower) ? 0
          : wordStart.test(name) ? 1
            : fuzzyRx && fuzzyRx.test(name) ? 2
              : wordStart.test(society) ? 3 : 4;
      } else {
        rank = bhkRx && bhkRx.test(name) ? 0 : 1;
      }
      // What the search page should look for to land on this listing: a stored field
      // the `areas` filter reads. Cut at the first comma, since `areas` is comma-separated.
      const stored = String(p.propertyName || p.propertyTitle || p.title || society || area || city).trim();
      const term = stored.split(',')[0].trim() || stored;
      // 'name': the typed text names this listing (or its society), so the sheet
      // offers it as a project that opens directly. 'place': it only matched on
      // its address — the locality / city rows below already cover it.
      const nameHit = rank <= 3 || !!(fuzzyRx && fuzzyRx.test(society));
      return {
        id: String(p._id),
        slug: p.slug || '',
        name,
        term,
        where,
        type: [bhk && !name.includes(bhk) ? bhk : '', type].filter(Boolean).join(' '),
        city,
        matchedOn: !text || nameHit ? 'name' : 'place',
        rank,
        home: homeCity && city.toLowerCase().includes(homeCity) ? 0 : 1
      };
    });
    suggestions.sort((a, b) => a.home - b.home || a.rank - b.rank);

    // Localities and cities that match the text and have listings in this tab
    // (and of the typed BHK), like a portal's "Vijay Nagar, Indore — Locality" rows.
    const textRx = fuzzyRx || wordStart;
    const places = textRx ? await placeSuggestions(baseClauses, textRx, homeCity, lower) : [];

    // Nothing in this tab at all → say which other tabs do have it, so the user
    // isn't left guessing that a Rent listing is hidden behind the Buy tab.
    let otherTabs = [];
    const currentTab = resolveTab(tab, transactionType, propertyCategory);
    if (text && currentTab && !rows.length && !places.length) {
      const regexes = [wordStart, fuzzyRx].filter(Boolean);
      const textMatch = { $or: fields.flatMap((f) => regexes.map((rx) => ({ [f]: rx }))) };
      const bhkClause = bhkIntents.length ? [buildBhkMatch(bhkIntents, [], { includeDescription: false })] : [];
      const counts = await Promise.all(TAB_ORDER.filter((k) => !(TAB_GROUPS[currentTab] || [currentTab]).includes(k)).map(async (k) => ({
        tab: k,
        count: await Property.countDocuments({ $and: [{ status: 'approved', isLive: true }, buildTabFilter(k), ...bhkClause, textMatch] }).limit(99)
      })));
      otherTabs = counts.filter((c) => c.count > 0).sort((a, b) => b.count - a.count);
    }

    res.json({
      success: true,
      suggestions: suggestions.slice(0, limit).map(({ rank, home, ...s }) => s),
      places,
      otherTabs
    });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

export const getSearchSuggestions = async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const limit = Math.min(parseInt(req.query.limit, 10) || 12, 25);
    const homeCity = String(req.query.city || '').trim();
    const { tab, transactionType, propertyCategory } = req.query;
    const tabFilter = buildTabFilter(tab, transactionType, propertyCategory);

    const tabClauses = [{ status: 'approved', isLive: true }];
    if (tabFilter && Object.keys(tabFilter).length > 0) tabClauses.push(tabFilter);

    const bucketsFor = (clauses) => Property.aggregate([
      { $match: clauses.length === 1 ? clauses[0] : { $and: clauses } },
      {
        $project: {
          city: {
            $trim: { input: { $ifNull: ['$address.city', ''] } }
          },
          propertyType: { $ifNull: ['$propertyType', ''] },
          transactionType: { $ifNull: ['$transactionType', ''] },
          availability: {
            $ifNull: ['$availability', { $ifNull: ['$dynamicData.availability', ''] }]
          },
          bhk: {
            $ifNull: ['$dynamicData.bhkType',
              { $ifNull: ['$dynamicData.bhk',
                { $ifNull: ['$buyDetails.bhkType',
                  { $ifNull: ['$buyDetails.type',
                    { $ifNull: ['$rentDetails.type', ''] }] }] }] }]
          }
        }
      },
      { $match: { city: { $ne: '' }, propertyType: { $ne: '' } } },
      {
        $group: {
          _id: {
            cityKey: { $toLower: '$city' },
            propertyType: { $toLower: '$propertyType' },
            availability: '$availability',
            bhk: '$bhk',
            transactionType: '$transactionType'
          },
          city: { $first: '$city' },
          propertyType: { $first: '$propertyType' },
          count: { $sum: 1 }
        }
      },
      { $sort: { count: -1 } },
      { $limit: 400 }
    ]);

    const suggest = (buckets) => rankSuggestions(buckets.map((b) => ({
      city: titleCaseCity(b.city),
      propertyType: displayPropertyType(b.propertyType),
      rawType: b.propertyType,
      availability: displayAvailability(b._id?.availability),
      bhk: displayBhk(b._id?.bhk),
      transactionType: b._id?.transactionType || '',
      count: b.count
    })), q, limit);

    // The user's own city first; if nothing there matches what was typed (e.g. they
    // typed another city like "Bengaluru"), look across every city.
    let suggestions = homeCity
      ? suggest(await bucketsFor([...tabClauses, { 'address.city': safeRegex(homeCity, { exact: false }) }]))
      : [];
    if (suggestions.length === 0) suggestions = suggest(await bucketsFor(tabClauses));

    res.json({ success: true, query: q, suggestions });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

/**
 * Lets the listing wizard find out, before asking the user to do anything,
 * whether they can submit — and if not, why (trial still running vs expired).
 */
/**
 * The wizard / listings page calls this when the user actually lands on the
 * paywall (as opposed to merely fetching eligibility on page load). The
 * server re-evaluates eligibility itself — the client only signals "I reached
 * the paywall" — and records the subscription lead if they really are blocked.
 */
export const reportPaywallHit = async (req, res) => {
  try {
    const eligibility = await getListingEligibility(req.user);
    if (!eligibility.found) {
      return res.status(404).json({ success: false, message: 'Account not found' });
    }
    const propertyId = req.body?.propertyId || undefined;
    safeRecordSubscriptionLead(req.user, eligibility, { propertyId, sourceUrl: req.body?.sourceUrl });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

export const getMyListingEligibility = async (req, res) => {
  try {
    const eligibility = await getListingEligibility(req.user);
    if (!eligibility.found) {
      return res.status(404).json({ success: false, message: 'Account not found' });
    }
    res.json({ success: true, eligibility });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

/**
 * Promotes an existing draft to 'pending' (submitted for approval).
 *
 * This is the path used both by the wizard's "Skip" during an active trial and
 * by the Submit action on a draft in My Listings, so the metering gate lives
 * here rather than being duplicated in the client.
 */
export const submitPropertyForApproval = async (req, res) => {
  try {
    const property = await Property.findById(req.params.id);
    if (!property) return res.status(404).json({ success: false, message: 'Property not found' });

    if (String(property.userId) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: 'Not authorised to submit this property' });
    }

    if (!['draft', 'rejected'].includes(property.status)) {
      return res.status(400).json({
        success: false,
        message: `This property is already ${property.status}.`
      });
    }

    // A property-level subscription (the new system — see
    // subscriptionActivationService.applyPromotionToProperties) covers THIS
    // listing on its own terms and must clear it for submission regardless of
    // the account's free-trial state. Without this check, a builder who just
    // paid for this exact property would still be bounced back to the paywall
    // by the old trial gate below, which has never heard of the new system.
    const hasPropertySubscription = property.promotion?.isActive === true;

    if (!hasPropertySubscription) {
      const eligibility = await getListingEligibility(req.user);
      if (!eligibility.found) {
        return res.status(404).json({ success: false, message: 'Account not found' });
      }
      if (!eligibility.canSubmit) {
        // Blocked by the paywall → lead for admin (fire-and-forget, never blocks).
        safeRecordSubscriptionLead(req.user, eligibility, { propertyId: req.params?.id });
        return res.status(403).json({
          success: false,
          message: eligibility.message,
          trialExpired: eligibility.trialExpired,
          reason: eligibility.reason,
          title: eligibility.title,
          limitReached: eligibility.limitReached,
          eligibility
        });
      }
    }

    property.status = 'pending';
    property.isLive = false;
    await property.save();

    notifyAdminOfNewProperty(property, req.user).catch(e => console.error(e));

    res.json({ success: true, property, message: 'Submitted for approval.' });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
};

export const getPropertyDetails = async (req, res) => {
  try {
    const { id } = req.params;
    // Accepts either the raw Mongo _id (old links, still honoured forever so
    // nothing that was ever shared or bookmarked breaks) or the SEO slug
    // (sujay-global-elara-hyderabad-npxid-1a2b3c4d) new links now use.
    const lookup = mongoose.isValidObjectId(id) ? { _id: id } : { slug: id };

    // SECURITY: this endpoint is public. Populating the whole owner document
    // exposed their password hash, Aadhaar/PAN numbers and scans, FCM tokens,
    // wallet, addresses, phone and email to anyone. Only public profile
    // fields are returned now (builder certificate files stay private too).
    const PUBLIC_OWNER_FIELDS = [
      'name', 'role', 'profileImage', 'createdAt', 'memberSinceDate', 'totalListingsCount', 'partnerSince',
      'builderProfile.companyName', 'builderProfile.brandLogo', 'builderProfile.description',
      'builderProfile.establishedYear', 'builderProfile.activeProjects', 'builderProfile.completedProjects',
      'builderProfile.awards', 'builderProfile.reraRegistrationNumber', 'builderProfile.approvalStatus'
    ].join(' ');

    let property = await Property.findOneAndUpdate(
      lookup,
      { $inc: { views: 1 } },
      { new: true }
    ).populate('userId', PUBLIC_OWNER_FIELDS).populate('builderProjectDetails');

    // Fallback to Project collection if not found in Property
    if (!property) {
      property = await Project.findOneAndUpdate(
        lookup,
        { $inc: { views: 1 } },
        { new: true }
      ).populate('userId', PUBLIC_OWNER_FIELDS);

      // If found in project, map embedded fields to builderProjectDetails for frontend compatibility
      if (property) {
        // We create a virtual builderProjectDetails object to satisfy the frontend expectation
        // flattenMaps so dynamicData (a Mongoose Map) survives JSON serialisation
        const projectObj = property.toObject({ flattenMaps: true });
        projectObj.builderProjectDetails = {
          possessionStatus: projectObj.possessionStatus,
          possessionYear: projectObj.possessionYear,
          ratings: projectObj.ratings,
          priceHistory: projectObj.priceHistory,
          paymentPlanUrl: projectObj.paymentPlanUrl
        };
        property = projectObj;
      }
    }

    if (!property) return res.status(404).json({ message: 'Property/Project not found' });

    // roomTypes/documents are keyed by the document's real _id — a slug was
    // never valid there, and now that `id` might BE a slug, resolving it via
    // the property we just found (rather than the raw param) is what makes
    // this still work.
    const realId = property._id;
    const roomTypes = await RoomType.find({ propertyId: realId, isActive: true });

    // Verification documents (licences, certificates, ownership proof) are only
    // for the listing's owner (edit wizards) and admins — not the public.
    const ownerId = String(property.userId?._id || property.userId || '');
    const viewer = req.user;
    const canSeeDocuments = !!viewer && (
      String(viewer._id) === ownerId ||
      ['admin', 'superadmin', 'manager'].includes(viewer.role)
    );
    const documents = canSeeDocuments ? await PropertyDocument.findOne({ propertyId: realId }) : null;
    res.json({ success: true, property, roomTypes, documents });
  } catch (e) {
    res.status(500).json({ message: e.message });
  }
};

export const deleteProperty = async (req, res) => {
  try {
    const propertyId = req.params.id;
    // Ensure the property belongs to the logged-in partner or user
    const property = await Property.findOne({
      _id: propertyId,
      $or: [

        { userId: req.user._id }
      ]
    });

    if (!property) {
      return res.status(404).json({ message: 'Property not found or unauthorized' });
    }

    // Delete associated room types
    await RoomType.deleteMany({ propertyId });

    // Delete associated documents
    await PropertyDocument.deleteMany({ propertyId });

    // Delete the property
    await Property.findByIdAndDelete(propertyId);

    res.status(200).json({ message: 'Property deleted successfully' });
  } catch (error) {
    console.error('Delete property error:', error);
    res.status(500).json({ message: 'Failed to delete property' });
  }
};

/**
 * @desc    Get Property Contact Details (Enforces Lead Capping)
 * @route   GET /api/properties/:id/reveal-contact
 * @access  Public (Optional Login)
 */
export const revealContact = async (req, res) => {
  try {
    const { id } = req.params;
    // Same slug-or-id resolution as getPropertyDetails — this is called from
    // the same detail page, which may now be on a slug URL.
    const lookup = mongoose.isValidObjectId(id) ? { _id: id } : { slug: id };
    const property = await Property.findOne(lookup);

    if (!property) return res.status(404).json({ message: 'Property not found' });

    let partner = null;
    if (property.userId) {
      const userDoc = await User.findById(property.userId).populate('subscription.planId');
      if (userDoc && ['owner', 'broker', 'builder'].includes(userDoc.role)) {
        partner = userDoc;
      }
    }
    if (partner) {
      const sub = partner.subscription;
      const plan = sub?.planId;

      const isSubscriptionActive =
        sub?.status === 'active' &&
        sub?.expiryDate &&
        new Date(sub.expiryDate) > new Date();

      let isTrialActive = false;
      if (!isSubscriptionActive) {
        // Still inside the admin-configured free window? (lifetime / listing-only
        // free access has no clock, so it never expires here.)
        const PlatformSettings = (await import('../models/PlatformSettings.js')).default;
        const settings = await PlatformSettings.getSettings();
        isTrialActive = isFreeAccessActive(settings, partner, partner.role);
      }

      if (!isSubscriptionActive && !isTrialActive) {
        const PlatformSettings = (await import('../models/PlatformSettings.js')).default;
        const settings = await PlatformSettings.getSettings();

        return res.status(200).json({
          success: true,
          subscriptionExpired: true,
          message: `This seller's subscription has expired. Their contact details are currently unavailable.`,
          contactNumber: settings.supportPhone || '+916304471791'
        });
      }

      // If active subscription and has a plan, check limits
      if (isSubscriptionActive && plan) {
        // Logic for Silver Tier Lead Capping
        if (plan.tier === 'silver' && plan.leadCap > 0) {
          if ((sub.leadsUsedThisMonth || 0) >= plan.leadCap) {
            return res.status(403).json({
              success: false,
              message: 'Partner lead limit reached. Try another property.',
              limitReached: true
            });
          }
        }

        // Increment leads count
        partner.subscription.leadsUsedThisMonth = (sub.leadsUsedThisMonth || 0) + 1;
        await partner.save();
      }
    }

    // Increment property enquiryCount for action-based lead tracking
    await Property.findByIdAndUpdate(property._id, { $inc: { enquiryCount: 1 } });

    res.json({
      success: true,
      contactNumber: property.contactNumber
    });

  } catch (error) {
    console.error('Reveal Contact Error:', error);
    res.status(500).json({ message: 'Failed to reveal contact' });
  }
};

/**
 * @desc    Get Recommended Sellers (Partners with Premium Plans & High Activity)
 * @route   GET /api/properties/recommended-sellers
 * @access  Public
 */
export const getRecommendedSellers = async (req, res) => {
  try {
    const pipeline = [
      {
        $match: {
          partnerApprovalStatus: 'approved',
          'subscription.status': 'active'
        }
      },
      {
        $lookup: {
          from: 'subscriptionplans',
          localField: 'subscription.planId',
          foreignField: '_id',
          as: 'plan'
        }
      },
      { $unwind: '$plan' },
      // Sort by rankingWeight (Diamond=5, etc.) then by creation date
      { $sort: { 'plan.rankingWeight': -1, createdAt: -1 } },
      { $limit: 10 },
      {
        $lookup: {
          from: 'properties',
          localField: '_id',
          foreignField: 'userId',
          pipeline: [{ $match: { status: 'approved', isLive: true } }],
          as: 'activeProperties'
        }
      },
      {
        $addFields: {
          totalListings: { $size: '$activeProperties' },
          experienceYears: {
            $floor: {
              $divide: [
                { $subtract: [new Date(), '$partnerSince'] },
                1000 * 60 * 60 * 24 * 365
              ]
            }
          }
        }
      },
      {
        $project: {
          password: 0,
          otp: 0,
          otpExpires: 0,
          fcmTokens: 0,
          aadhaarNumber: 0,
          aadhaarFront: 0,
          aadhaarBack: 0,
          panNumber: 0,
          panCardImage: 0,
          activeProperties: 0,
          'subscription.transactionId': 0
        }
      }
    ];

    const partners = await Partner.aggregate(pipeline);
    res.json(partners);
  } catch (err) {
    console.error('getRecommendedSellers error:', err);
    res.status(500).json({ message: err.message });
  }
};

export const getAdminPropertiesByLocation = async (req, res) => {
  try {
    const { city, state } = req.query;

    // Handpicked is an admin decision for the whole site, so every user sees
    // every handpicked listing. The selected city only decides ORDER (its
    // listings come first) — filtering by it hid the section entirely for
    // anyone whose city had no handpicked listings. A handpick with a
    // duration stops showing once its endDate passes.
    const query = {
      status: 'approved',
      isLive: true,
      'featuredDetails.isFeatured': true,
      $or: [
        { 'featuredDetails.endDate': null },
        { 'featuredDetails.endDate': { $gt: new Date() } }
      ]
    };

    const norm = (v) => String(v || '').trim().toLowerCase();
    const wantCity = ['all', 'any'].includes(norm(city)) ? '' : norm(city);
    const wantState = norm(state);
    const locationScore = (p) => {
      const a = p.address || {};
      let score = 0;
      if (wantCity) {
        const fields = [a.city, a.district, a.area, a.fullAddress].map(norm).filter(Boolean);
        if (fields.some(f => f === wantCity || f.includes(wantCity) || wantCity.includes(f))) score += 2;
      }
      if (wantState && norm(a.state).includes(wantState)) score += 1;
      return score;
    };

    const [projectModelList, propertyModelList] = await Promise.all([
      Project.find(query).populate({ path: 'featuredDetails.planId', strictPopulate: false }).populate('userId', 'role').lean().catch(() => []),
      Property.find(query).populate({ path: 'featuredDetails.planId', strictPopulate: false }).populate('userId', 'role').lean().catch(() => [])
    ]);

    const combinedList = [...projectModelList];
    propertyModelList.forEach(p => {
      if (p && !combinedList.some(existing => existing && String(existing._id) === String(p._id))) {
        combinedList.push(p);
      }
    });

    const CONFIG_ARRAY_KEYS = [
      'unitConfigurations',
      'villaConfigurations',
      'plotConfigurations',
      'commercialConfigurations',
      'rentalConfigurations',
      'floorPlans'
    ];
    const resolveConfigMinPrice = (p) => {
      const candidates = [p?.priceRange?.min];
      for (const src of [p?.dynamicData, p]) {
        if (!src || typeof src !== 'object') continue;
        for (const key of CONFIG_ARRAY_KEYS) {
          if (!Array.isArray(src[key])) continue;
          for (const row of src[key]) {
            if (!row || typeof row !== 'object') continue;
            candidates.push(row.price, row.startingPrice, row.expectedPrice, row.minPrice, row.totalPrice, row.monthlyRent, row.rent);
          }
        }
      }
      const nums = candidates
        .map((v) => Number(typeof v === 'string' ? v.replace(/,/g, '') : v))
        .filter((n) => Number.isFinite(n) && n > 0);
      return nums.length ? Math.min(...nums) : null;
    };

    const properties = combinedList.map(p => {
      let minP =
        p.startingPrice ||
        p.minPrice ||
        p.priceRange?.min ||
        p.buyDetails?.expectedPrice ||
        p.rentDetails?.monthlyRent ||
        p.dynamicData?.startingPrice ||
        p.dynamicData?.minPrice ||
        p.dynamicData?.price ||
        p.dynamicData?.expectedPrice ||
        null;
      if (!minP && Array.isArray(p.dynamicData?.towers)) {
        for (const t of p.dynamicData.towers) {
          if (t.minPrice) { minP = t.minPrice; break; }
        }
      }
      if (!minP) {
        minP = resolveConfigMinPrice(p);
      }
      if (!minP && p.dynamicData?.bpd_currentPricePerSqft && p.dynamicData?.carpetArea) {
        const sqft = Number(p.dynamicData.carpetArea);
        const pSqft = Number(p.dynamicData.bpd_currentPricePerSqft);
        if (sqft > 0 && pSqft > 0) minP = sqft * pSqft;
      }
      return { ...p, startingPrice: minP };
    });

    // Sort: 1. Featured Plan Weight -> 2. Hierarchy (Admin > Builder > Broker/Owner) -> 3. Date
    const sortedProperties = properties.sort((a, b) => {
      const getPlanWeight = (p) => (p.featuredDetails?.isFeatured && p.featuredDetails?.planId) ? (p.featuredDetails.planId.weight || 0) : 0;
      const getRoleWeight = (p) => {
        if (p.isAddedByAdmin && !p.userId) return 4; // Admin pure
        const role = p.userId?.role;
        if (role === 'builder') return 3;
        if (role === 'broker' || role === 'owner') return 2;
        return 1;
      };

      const locDiff = locationScore(b) - locationScore(a);
      if (locDiff !== 0) return locDiff;

      const planDiff = getPlanWeight(b) - getPlanWeight(a);
      if (planDiff !== 0) return planDiff;

      const roleDiff = getRoleWeight(b) - getRoleWeight(a);
      if (roleDiff !== 0) return roleDiff;

      return new Date(b.createdAt) - new Date(a.createdAt);
    });

    res.status(200).json({ success: true, properties: sortedProperties });
  } catch (error) {
    console.error('Get Admin Properties By Location Error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Admin-picked "Featured Properties" for the home screen
 * @route   GET /api/properties/featured?city=
 * @access  Public
 * Listings in the requested city come first; the rest follow so the section
 * is never empty just because the admin featured listings elsewhere.
 */
export const getHomeFeaturedProperties = async (req, res) => {
  try {
    const now = new Date();
    const query = {
      status: 'approved',
      isLive: true,
      'homeFeatured.isActive': true,
      $or: [{ 'homeFeatured.endDate': null }, { 'homeFeatured.endDate': { $gt: now } }]
    };

    const [projects, properties] = await Promise.all([
      Project.find(query).populate({ path: 'dynamicCategory', strictPopulate: false }).lean().catch(() => []),
      Property.find(query).populate({ path: 'dynamicCategory', strictPopulate: false }).lean().catch(() => [])
    ]);

    const seen = new Set();
    const list = [...projects, ...properties].filter(p => {
      const id = String(p._id);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });

    const city = String(req.query.city || '').trim().toLowerCase();
    const inCity = (p) => {
      if (!city || city === 'all' || city === 'any') return 0;
      const pc = String(p.address?.city || p.address?.district || '').trim().toLowerCase();
      return pc && (pc === city || pc.includes(city) || city.includes(pc)) ? 1 : 0;
    };

    list.sort((a, b) => {
      const cd = inCity(b) - inCity(a);
      if (cd !== 0) return cd;
      const od = (a.homeFeatured?.order || 0) - (b.homeFeatured?.order || 0);
      if (od !== 0) return od;
      return new Date(b.homeFeatured?.startDate || b.createdAt) - new Date(a.homeFeatured?.startDate || a.createdAt);
    });

    res.status(200).json({ success: true, properties: list.slice(0, 20) });
  } catch (error) {
    console.error('Get Home Featured Properties Error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// Returns all distinct cities (with districts) where admin has added live properties
export const getAdminPropertyCities = async (req, res) => {
  try {
    // Step 1: Aggregate both collections to get cities with count
    //
    // This used to also require `featuredDetails.isFeatured: true`, which
    // has nothing to do with "which cities have live listings" — that flag
    // is for the separate Featured Showcases carousel. With only 2 of the
    // ~20 approved+live properties ever marked featured, the city picker
    // (AdminPropertiesSection) had almost nothing to show and always fell
    // back to its hardcoded Bengaluru default, hiding real inventory in
    // Indore, Pune, Bhopal, Noida and others.
    const matchStage = {
      status: 'approved',
      isLive: true,
      'address.city': { $exists: true, $ne: '' }
    };

    const [projectCities, propertyCities] = await Promise.all([
      Project.aggregate([
        { $match: matchStage },
        { $group: { _id: { city: '$address.city', district: { $ifNull: ['$address.district', null] } }, state: { $first: '$address.state' }, count: { $sum: 1 } } }
      ]).catch(() => []),
      Property.aggregate([
        { $match: matchStage },
        { $group: { _id: { city: '$address.city', district: { $ifNull: ['$address.district', null] } }, state: { $first: '$address.state' }, count: { $sum: 1 } } }
      ]).catch(() => [])
    ]);

    // Merge city results
    const cityMap = {};
    [...projectCities, ...propertyCities].forEach(item => {
      const cityName = item._id.city;
      if (!cityMap[cityName]) {
        cityMap[cityName] = { city: cityName, state: item.state, count: 0, districts: [] };
      }
      cityMap[cityName].count += item.count;
    });

    const result = Object.values(cityMap);
    res.status(200).json({ success: true, cities: result });
  } catch (error) {
    console.error('Get Admin Property Cities Error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get stats for a specific property (for Owner Dashboard)
 * @route   GET /api/properties/:id/stats
 * @access  Private (Owner/Admin)
 */
export const getPropertyStats = async (req, res) => {
  try {
    const { id } = req.params;
    const property = await Property.findById(id);
    if (!property) return res.status(404).json({ message: 'Property not found' });

    // Authorization check
    if (String(property.userId) !== String(req.user._id) &&
      String(property.userId) !== String(req.user._id) &&
      req.user.role !== 'admin' && req.user.role !== 'superadmin') {
      return res.status(403).json({ message: 'Unauthorized access to property stats' });
    }

    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const propObjectId = new mongoose.Types.ObjectId(id);

    const [totalBookings, monthBookings, totalRevenue, leadsAggregate, monthLeadsAggregate] = await Promise.all([
      Booking.countDocuments({ propertyId: id, bookingStatus: { $ne: 'cancelled' } }),
      Booking.countDocuments({ propertyId: id, bookingStatus: { $ne: 'cancelled' }, createdAt: { $gte: startOfMonth } }),
      Booking.aggregate([
        { $match: { propertyId: propObjectId, bookingStatus: { $in: ['confirmed', 'checked_in', 'checked_out', 'completed'] } } },
        { $group: { _id: null, total: { $sum: '$totalAmount' } } }
      ]),
      // Aggregate ALL leads (enquiries) for this property, grouped by type
      Enquiry.aggregate([
        { $match: { propertyId: propObjectId } },
        { $group: { _id: '$enquiryType', count: { $sum: 1 } } }
      ]),
      // This month's leads
      Enquiry.aggregate([
        { $match: { propertyId: propObjectId, createdAt: { $gte: startOfMonth } } },
        { $group: { _id: '$enquiryType', count: { $sum: 1 } } }
      ])
    ]);

    // Build leads breakdown object
    const leadsBreakdown = { call: 0, whatsapp: 0, callback: 0, total: 0 };
    leadsAggregate.forEach(item => {
      if (item._id && leadsBreakdown.hasOwnProperty(item._id)) {
        leadsBreakdown[item._id] = item.count;
      }
      leadsBreakdown.total += item.count;
    });

    const monthLeadsBreakdown = { call: 0, whatsapp: 0, callback: 0, total: 0 };
    monthLeadsAggregate.forEach(item => {
      if (item._id && monthLeadsBreakdown.hasOwnProperty(item._id)) {
        monthLeadsBreakdown[item._id] = item.count;
      }
      monthLeadsBreakdown.total += item.count;
    });

    // Conversion rate: leads / views (as percentage)
    const totalViews = property.views || 0;
    const conversionRate = totalViews > 0
      ? Math.round((leadsBreakdown.total / totalViews) * 100 * 10) / 10
      : 0;

    res.json({
      success: true,
      stats: {
        totalBookings,
        bookingsThisMonth: monthBookings,
        totalRevenue: totalRevenue[0]?.total || 0,
        totalReviews: property.totalReviews || 0,
        avgRating: property.avgRating || 0,
        totalViews,
        // Leads — action-based contacts (call, whatsapp, callback enquiries)
        totalLeads: leadsBreakdown.total,
        leadsThisMonth: monthLeadsBreakdown.total,
        leadsBreakdown,
        monthLeadsBreakdown,
        // Contact reveals via revealContact endpoint
        contactReveals: property.enquiryCount || 0,
        conversionRate
      }
    });
  } catch (error) {
    console.error('Get Property Stats Error:', error);
    res.status(500).json({ message: error.message });
  }
};

export const getPartnerPublicDetails = async (req, res) => {
  try {
    const { id } = req.params;

    // First try to find a Partner
    let partner = await Partner.findById(id)
      .select('name email phone businessName businessAddress partnerSince profileImage subscription role')
      .populate('subscription.planId');

    // If not found, try to find a User (who might be an owner or broker)
    if (!partner) {
      const user = await User.findById(id)
        .select('name email phone businessName partnerSince profileImage subscription role')
        .populate('subscription.planId');
      if (user && ['owner', 'broker', 'builder'].includes(user.role)) {
        partner = user;
      }
    }

    if (!partner) {
      return res.status(404).json({ success: false, message: 'Seller not found' });
    }

    // Fetch all live properties of this seller
    const properties = await Property.find({
      $or: [
        { userId: id },
        { userId: id }
      ],
      status: 'approved',
      isLive: true
    });

    res.status(200).json({
      success: true,
      partner: {
        _id: partner._id,
        name: partner.name,
        email: partner.email,
        phone: partner.phone,
        businessName: partner.businessName || '',
        businessAddress: partner.businessAddress || '',
        partnerSince: partner.partnerSince || partner.createdAt,
        profileImage: partner.profileImage || '',
        role: partner.role || 'partner',
        subscriptionTier: partner.subscription?.planId?.tier || 'free'
      },
      properties
    });
  } catch (error) {
    console.error('getPartnerPublicDetails Error:', error);
    res.status(500).json({ success: false, message: 'Server error fetching seller profile' });
  }
};


