import User from '../models/User.js';
import Partner from '../models/Partner.js';
import Cart from '../models/Cart.js';
import Project from '../models/Project.js';
import Property from '../models/Property.js';
import bcrypt from 'bcryptjs';
import Admin from '../models/Admin.js';
import { createNotification } from './notificationControllers/notificationController.js';

// @desc    Get user profile
// @route   GET /api/users/profile
// @access  Private
export const getUserProfile = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);

    if (user) {
      const userData = {
        _id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        isPartner: user.isPartner,
        profileImage: user.profileImage,
        createdAt: user.createdAt,
        partnerSince: user.partnerSince,
        isVip: user.isVip || false,
        vipExpiry: user.vipExpiry || null,
        builderProfile: user.builderProfile
      };
      res.json({
        success: true,
        user: userData,
        // Also spread fields at root level for backward compatibility
        ...userData
      });
    } else {
      // Check if it's a partner
      const partner = await Partner.findById(req.user._id);
      if (partner) {
        const partnerData = {
          _id: partner._id,
          name: partner.name,
          email: partner.email,
          phone: partner.phone,
          role: partner.role,
          isPartner: partner.isPartner,
          partnerApprovalStatus: partner.partnerApprovalStatus,
          profileImage: partner.profileImage,
          createdAt: partner.createdAt,
          partnerSince: partner.partnerSince,
          address: partner.address,
          aadhaarNumber: partner.aadhaarNumber,
          panNumber: partner.panNumber
        };
        res.json({
          success: true,
          user: partnerData,
          ...partnerData
        });
      } else {
        res.status(404).json({ message: 'User not found' });
      }
    }
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Get checkout data (user profile + app settings)
// @route   GET /api/users/checkout-data
// @access  Private
export const getCheckoutData = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    res.json({
      success: true,
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        addresses: user.addresses || [],
        isVip: user.isVip || false,
        vipExpiry: user.vipExpiry || null,
        plans: user.plans || null
      },
      settings: {
        visitedCharges: 29,
        serviceGstPercentage: 18
      },
      bookingModel: 'worker'
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Sync local cart to database
// @route   POST /api/users/cart/sync
// @access  Private
import mongoose from 'mongoose';

export const syncCart = async (req, res) => {
  try {
    const { items } = req.body;
    
    // Check if user exists
    if (!req.user || !req.user._id) {
      return res.status(401).json({ success: false, message: 'Not authorized' });
    }

    const processedItems = (items || []).map(item => {
      // Create a copy without invalid _id
      const cleanItem = { ...item };
      // Clean invalid ObjectIds to prevent Mongoose CastErrors
      const objectIdFields = ['_id', 'serviceId', 'categoryId', 'vendorId'];
      objectIdFields.forEach(field => {
        if (cleanItem[field] && !mongoose.Types.ObjectId.isValid(cleanItem[field])) {
          delete cleanItem[field];
        }
      });
      // Coerce required numeric fields (estimate-based items send 0; malformed
      // catalog data can otherwise leave these undefined and fail schema validation)
      cleanItem.serviceCount = Math.max(1, Number(cleanItem.serviceCount) || 1);
      cleanItem.price = Number.isFinite(Number(cleanItem.price)) ? Number(cleanItem.price) : 0;
      cleanItem.unitPrice = Number.isFinite(Number(cleanItem.unitPrice)) ? Number(cleanItem.unitPrice) : 0;
      cleanItem.category = cleanItem.category || 'General';
      cleanItem.title = cleanItem.title || 'Service';
      cleanItem.bookingMode = cleanItem.bookingMode === 'instant' || cleanItem.isInstant === true ? 'instant' : 'slot';
      cleanItem.isInstant = cleanItem.bookingMode === 'instant';
      return cleanItem;
    });

    await Cart.findOneAndUpdate(
      { userId: req.user._id },
      { $set: { items: processedItems } },
      { upsert: true, new: true, runValidators: true }
    );

    res.json({ success: true, message: 'Cart synced successfully' });
  } catch (error) {
    console.error('Cart Sync Error:', error);
    try {
      import('fs').then(fs => fs.writeFileSync('cart_error.log', error.message + '\\n' + error.stack));
    } catch (e) {}
    res.status(500).json({ success: false, message: 'Server error syncing cart', error: error.message });
  }
};

// @desc    Update user profile
// @route   PUT /api/users/profile
// @access  Private
export const updateUserProfile = async (req, res) => {
  try {
    let user = await User.findById(req.user._id);
    let isPartner = false;

    if (!user) {
      user = await Partner.findById(req.user._id);
      isPartner = true;
    }

    if (user) {
      user.name = req.body.name || user.name;
      if (req.body.email) user.email = req.body.email;
      if (req.body.phone) user.phone = req.body.phone;

      if (req.body.password) {
        user.password = await bcrypt.hash(req.body.password, 10);
      }

      if (req.body.profileImage !== undefined) user.profileImage = req.body.profileImage;
      if (req.body.profileImagePublicId !== undefined) user.profileImagePublicId = req.body.profileImagePublicId;
      // SECURITY: isVip / vipExpiry are set only by the paid VIP flow, never by
      // the user themselves (this used to grant free VIP).
      if (req.body.addresses !== undefined) user.addresses = req.body.addresses;

      if (req.body.builderProfile && user.role === 'builder') {
        // Strip the admin-controlled fields. The old code stripped
        // `builderApprovalStatus`, which doesn't exist — so a builder could send
        // builderProfile.approvalStatus = 'approved' and approve themselves.
        const {
          approvalStatus, verificationMessage, builderApprovalStatus, builderVerificationMessage,
          ...safeBuilderProfile
        } = req.body.builderProfile;
        user.builderProfile = {
          ...(user.builderProfile ? user.builderProfile.toObject() : {}),
          ...safeBuilderProfile,
          approvalStatus: 'pending' // Force re-verification upon edit
        };
      }

      const updatedUser = await user.save();

      res.json({
        _id: updatedUser._id,
        name: updatedUser.name,
        email: updatedUser.email,
        phone: updatedUser.phone,
        role: updatedUser.role,
        isPartner: isPartner ? updatedUser.isPartner : user.isPartner,
        profileImage: updatedUser.profileImage,
        createdAt: updatedUser.createdAt,
        partnerSince: updatedUser.partnerSince,
        isVip: updatedUser.isVip || false,
        vipExpiry: updatedUser.vipExpiry || null,
        builderProfile: updatedUser.builderProfile,
        token: req.headers.authorization ? req.headers.authorization.split(' ')[1] : (req.cookies ? req.cookies.token : undefined)
      });
    } else {
      res.status(404).json({ message: 'User not found' });
    }
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
};

/**
 * @desc    Get user's saved places (Properties and Projects)
 * @route   GET /api/users/saved-places
 * @access  Private
 */
export const getSavedPlaces = async (req, res) => {
  try {
    const user = await User.findById(req.user._id)
      .populate('savedProperties')
      .populate('savedProjects')
      .populate('savedHotels');

    if (!user) {
      return res.json({ success: true, savedProperties: [], savedProjects: [], savedHotels: [] });
    }

    const validProperties = (user.savedProperties || []).filter(Boolean);
    const validProjects = (user.savedProjects || []).filter(Boolean);
    const validHotels = (user.savedHotels || []).filter(Boolean);

    res.json({
      success: true,
      savedProperties: validProperties,
      savedProjects: validProjects,
      savedHotels: validHotels
    });

  } catch (error) {
    console.error('Get Saved Places Error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

/**
 * @desc    Toggle Saved Place (Wishlist)
 * @route   POST /api/users/saved-places
 * @access  Private
 */
export const toggleSavedPlace = async (req, res) => {
  try {
    const { id, type } = req.body;
    const user = await User.findById(req.user._id);

    if (!user) {
      return res.status(403).json({ message: 'Only standard users can save properties' });
    }

    if (!id) {
      return res.status(400).json({ message: 'Listing ID is required' });
    }

    let resolvedId = String(id).trim();
    let resolvedType = type === 'project' ? 'project' : 'property';

    if (!mongoose.Types.ObjectId.isValid(resolvedId)) {
      const [projDoc, propDoc] = await Promise.all([
        Project.findOne({ slug: resolvedId }).select('_id').lean(),
        Property.findOne({ slug: resolvedId }).select('_id').lean(),
      ]);
      const matched = projDoc || propDoc;
      if (!matched) {
        return res.status(404).json({ message: 'Listing not found' });
      }
      resolvedId = String(matched._id);
      resolvedType = projDoc ? 'project' : 'property';
    } else if (resolvedType === 'project') {
      // Handpicked /Project detail pages can display either Project or Property docs;
      // store in the matching array so populate() in getSavedPlaces resolves it.
      const inProject = await Project.exists({ _id: resolvedId });
      if (!inProject) {
        const inProperty = await Property.exists({ _id: resolvedId });
        if (inProperty) resolvedType = 'property';
      }
    }

    let isSaved = false;
    if (resolvedType === 'project') {
      isSaved = user.savedProjects.some(pid => pid.toString() === resolvedId);
      if (isSaved) {
        user.savedProjects = user.savedProjects.filter(pid => pid.toString() !== resolvedId);
      } else {
        user.savedProjects.push(resolvedId);
      }
    } else {
      isSaved = user.savedProperties.some(pid => pid.toString() === resolvedId);
      if (isSaved) {
        user.savedProperties = user.savedProperties.filter(pid => pid.toString() !== resolvedId);
      } else {
        user.savedProperties.push(resolvedId);
      }
    }

    await user.save();

    res.json({
      success: true,
      message: isSaved ? 'Removed from saved' : 'Added to saved',
      savedProperties: user.savedProperties,
      savedProjects: user.savedProjects
    });

  } catch (error) {
    console.error('Toggle Saved Place Error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Update FCM Token
// @route   POST /api/users/fcm-token
// @access  Private
export const updateFcmToken = async (req, res) => {
  try {
    const { fcmToken, platform } = req.body;

    if (!fcmToken) {
      return res.status(400).json({ success: false, message: 'Please provide FCM token' });
    }

    const targetPlatform = (platform === 'app' || platform === 'mobile') ? 'app' : 'web';
    const updateObj = {};
    updateObj[`fcmTokens.${targetPlatform}`] = fcmToken;

    let updatedUser = await User.findByIdAndUpdate(
      req.user._id,
      { $set: updateObj },
      { new: true, runValidators: true }
    );

    if (!updatedUser) {
      updatedUser = await Partner.findByIdAndUpdate(
        req.user._id,
        { $set: updateObj },
        { new: true, runValidators: true }
      );
    }

    if (!updatedUser) {
      const Admin = (await import('../models/Admin.js')).default;
      updatedUser = await Admin.findByIdAndUpdate(
        req.user._id,
        { $set: updateObj },
        { new: true, runValidators: true }
      );
    }

    if (!updatedUser) {
      return res.status(404).json({ message: 'User not found' });
    }
    res.json({
      success: true,
      message: `FCM token updated successfully for ${targetPlatform} platform`,
      data: {
        platform: targetPlatform,
        tokenUpdated: true
      }
    });

  } catch (error) {
    console.error('Update FCM Token Error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

/**
 * @desc    Get user notifications
 * @route   GET /api/users/notifications
 * @access  Private
 */
export const getNotifications = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    const Notification = (await import('../models/Notification.js')).default;

    // Create filter for the current user
    const filter = {
      userId: req.user._id,
      userType: req.user.role === 'partner' ? 'partner' : 'user'
    };

    const notifications = await Notification.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await Notification.countDocuments(filter);
    const unreadCount = await Notification.countDocuments({ ...filter, isRead: false });

    res.json({
      success: true,
      notifications,
      meta: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
        unreadCount
      }
    });

  } catch (error) {
    console.error('Get Notifications Error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

/**
 * @desc    Initialize/Mark Notification as Read (optional, but requested implicitly functionality usually goes with this)
 * @route   PUT /api/users/notifications/:id/read
 * @access  Private
 */
export const markNotificationRead = async (req, res) => {
  try {
    const { id } = req.params;
    const Notification = (await import('../models/Notification.js')).default;

    const notification = await Notification.findOne({
      _id: id,
      userId: req.user._id
    });

    if (!notification) {
      return res.status(404).json({ message: 'Notification not found' });
    }

    notification.isRead = true;
    notification.readAt = Date.now();
    await notification.save();

    res.json({ success: true, message: 'Marked as read' });
  } catch (error) {
    console.error('Mark Read Error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

/**
 * @desc    Delete Notifications (Single or Bulk)
 * @route   DELETE /api/users/notifications
 * @access  Private
 * @body    { ids: ["id1", "id2"] } or implicit query for single
 */
export const deleteNotifications = async (req, res) => {
  try {
    const { ids } = req.body;
    const Notification = (await import('../models/Notification.js')).default;

    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ message: 'No notification IDs provided' });
    }

    const result = await Notification.deleteMany({
      _id: { $in: ids },
      userId: req.user._id
    }); // end deleteMany

    res.json({
      success: true,
      message: `Deleted ${result.deletedCount} notifications`,
      deletedCount: result.deletedCount
    });

  } catch (error) {
    console.error('Delete Notifications Error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

/**
 * @desc    Mark All Notifications as Read
 * @route   PUT /api/users/notifications/read-all
 * @access  Private
 */
export const markAllNotificationsRead = async (req, res) => {
  try {
    const Notification = (await import('../models/Notification.js')).default;

    const result = await Notification.updateMany(
      { userId: req.user._id, isRead: false },
      { $set: { isRead: true, readAt: new Date() } }
    );

    res.json({
      success: true,
      message: 'All notifications marked as read',
      updatedCount: result.modifiedCount
    });

  } catch (error) {
    console.error('Mark All Read Error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};
/**
 * @desc    Update user role (Owner/Broker)
 * @route   PUT /api/users/role
 * @access  Private
 */
export const updateUserRole = async (req, res) => {
  try {
    const { role, builderData } = req.body;
    if (!['owner', 'broker', 'builder'].includes(role)) {
      return res.status(400).json({ message: 'Invalid role. Must be owner, broker or builder.' });
    }

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    user.role = role;
    
    if (role === 'builder' && builderData) {
      user.builderProfile = {
        companyName: builderData.companyName || '',
        reraRegistrationNumber: builderData.reraRegistrationNumber || '',
        gstNumber: builderData.gstNumber || ''
      };
    }

    await user.save();

    res.json({
      success: true,
      message: `Role updated to ${role} successfully`,
      user: {
        id: user._id,
        name: user.name,
        role: user.role,
        builderProfile: user.builderProfile
      }
    });
  } catch (error) {
    console.error('Update User Role Error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

/**
 * @desc    Validate promo code (e.g. First Booking)
 * @route   POST /api/users/validate-promo
 * @access  Private
 */
export const validatePromo = async (req, res) => {
  try {
    const { code, cityId, serviceType } = req.body;
    if (!code) {
      return res.status(400).json({ success: false, message: 'Promo code is required' });
    }

    // 1. Check HomeContent for first booking promo
    const HomeContent = (await import('../models/HomeContent.js')).default;
    const homeContent = await HomeContent.findOne(cityId ? { cityId } : {});
    
    if (!homeContent) {
      return res.status(404).json({ success: false, message: 'No promotions available for this city' });
    }

    // Is it the first booking code?
    if (homeContent.isFirstBookingVisible && homeContent.firstBookingCode && code.toUpperCase() === homeContent.firstBookingCode.toUpperCase()) {
      const Booking = (await import('../models/Booking.js')).default;
      const bookingCount = await Booking.countDocuments({ 
        userId: req.user._id, 
        bookingStatus: { $nin: ['cancelled', 'rejected', 'no_show', 'CANCELLED', 'no_vendors'] } 
      });

      console.log(`[PROMO] User: ${req.user._id}, Service: ${serviceType}, Bookings Found: ${bookingCount}`);

      if (bookingCount > 0) {
        return res.status(400).json({ 
          success: false, 
          message: 'This promo code is only valid for your first booking.' 
        });
      }

      // Valid first booking promo!
      return res.json({
        success: true,
        message: 'Promo code applied successfully!',
        discountPercentage: homeContent.firstBookingDiscount || 10,
        promoType: 'first_booking',
        code: homeContent.firstBookingCode
      });
    }

    return res.status(400).json({ success: false, message: 'Invalid or expired promo code' });

  } catch (error) {
    console.error('Validate Promo Error:', error);
    res.status(500).json({ success: false, message: 'Server error validating promo' });
  }
};

// @desc    Get recommended brokers
// @route   GET /api/users/recommended-brokers
// @access  Public
export const getRecommendedBrokers = async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 12;
    const page = parseInt(req.query.page) || 1;
    const skip = (page - 1) * limit;
    
    // Aggregation pipeline to fetch brokers, join their properties, calculate stats, and sort by active plan ranking/listings count.
    // Which brokers appear here is admin-curated (isRecommendedBroker), not
    // automatic — see AdminRecommendedBrokers.
    const brokers = await User.aggregate([
      { $match: { role: 'broker', isRecommendedBroker: true } },
      
      // Lookup active subscription plan for rankingWeight
      {
        $lookup: {
          from: 'subscriptions',
          let: { userId: '$_id' },
          pipeline: [
            { $match: { $expr: { $and: [ { $eq: ['$userId', '$$userId'] }, { $eq: ['$status', 'active'] } ] } } },
            { $lookup: { from: 'subscriptionplans', localField: 'planId', foreignField: '_id', as: 'planDetails' } },
            { $unwind: '$planDetails' }
          ],
          as: 'activeSubscription'
        }
      },
      
      // Lookup properties created by the broker
      {
        $lookup: {
          from: 'properties',
          let: { userId: '$_id' },
          pipeline: [
            { $match: { $expr: { $and: [ { $eq: ['$userId', '$$userId'] }, { $in: ['$status', ['approved', 'pending', 'draft']] } ] } } }
          ],
          as: 'listings'
        }
      },
      
      // Add calculated fields
      {
        $addFields: {
          rankingWeight: {
            $ifNull: [{ $arrayElemAt: ['$activeSubscription.planDetails.rankingWeight', 0] }, 0]
          },
          planName: {
            $ifNull: [{ $arrayElemAt: ['$activeSubscription.planDetails.name', 0] }, 'Basic']
          },
          totalListings: { $size: '$listings' },
          verifiedListings: {
            $size: {
              $filter: {
                input: '$listings',
                as: 'listing',
                cond: { $eq: ['$$listing.isVerified', true] }
              }
            }
          },
          expertLocalities: {
            $reduce: {
              input: '$listings.address.area',
              initialValue: [],
              in: {
                $cond: [
                  { $and: [ { $ne: ['$$this', null] }, { $not: { $in: ['$$this', '$$value'] } } ] },
                  { $concatArrays: ['$$value', ['$$this']] },
                  '$$value'
                ]
              }
            }
          },
          expertCities: {
            $reduce: {
              input: '$listings.address.city',
              initialValue: [],
              in: {
                $cond: [
                  { $and: [ { $ne: ['$$this', null] }, { $not: { $in: ['$$this', '$$value'] } } ] },
                  { $concatArrays: ['$$value', ['$$this']] },
                  '$$value'
                ]
              }
            }
          },
          propertyCategories: {
            $reduce: {
              input: '$listings.propertyCategory',
              initialValue: [],
              in: {
                $cond: [
                  { $and: [ { $ne: ['$$this', null] }, { $not: { $in: ['$$this', '$$value'] } } ] },
                  { $concatArrays: ['$$value', ['$$this']] },
                  '$$value'
                ]
              }
            }
          },
          // Format join date for "Member Since"
          memberSince: '$createdAt'
        }
      },
      
      // Clean up the output
      {
        $project: {
          name: 1,
          phone: 1,
          email: 1,
          address: 1,
          isVerified: 1,
          profileImage: 1,
          rankingWeight: 1,
          planName: 1,
          totalListings: 1,
          verifiedListings: 1,
          expertLocalities: 1,
          expertCities: 1,
          propertyCategories: 1,
          memberSince: 1,
          partnerSince: 1,
          createdAt: 1,
          recommendedBrokerOrder: 1
        }
      },

      // Sort: admin's chosen order first (lower = earlier), then most
      // listings, then highest plan ranking as a tiebreaker.
      { $sort: { recommendedBrokerOrder: 1, totalListings: -1, rankingWeight: -1, _id: -1 } },
      
      {
        $facet: {
          metadata: [{ $count: 'totalCount' }],
          data: [{ $skip: skip }, { $limit: limit }]
        }
      }
    ]);
    
    const totalCount = brokers[0].metadata[0] ? brokers[0].metadata[0].totalCount : 0;
    const paginatedBrokers = brokers[0].data;
    
    res.json({ success: true, brokers: paginatedBrokers, total: totalCount, page, pages: Math.ceil(totalCount / limit) });
  } catch (error) {
    console.error('Error fetching recommended brokers:', error);
    res.status(500).json({ success: false, message: 'Server Error' });
  }
};

// @desc    Get broker profile
// @route   GET /api/users/broker/:id
// @access  Public
export const getBrokerProfile = async (req, res) => {
  try {
    const brokerId = req.params.id;
    const PlatformSettings = (await import('../models/PlatformSettings.js')).default;
    const settings = await PlatformSettings.getSettings();
    
    // Validate if it's a valid ObjectId (import mongoose in controller or use generic error handling)
    if (!brokerId || brokerId.length !== 24) {
      return res.status(404).json({ success: false, message: 'Broker not found' });
    }

    const brokerData = await User.aggregate([
      { $match: { _id: new (await import('mongoose')).default.Types.ObjectId(brokerId), role: 'broker' } },
      
      {
        $lookup: {
          from: 'subscriptions',
          let: { userId: '$_id' },
          pipeline: [
            { $match: { $expr: { $and: [ { $eq: ['$userId', '$$userId'] }, { $eq: ['$status', 'active'] } ] } } },
            { $lookup: { from: 'subscriptionplans', localField: 'planId', foreignField: '_id', as: 'planDetails' } },
            { $unwind: '$planDetails' }
          ],
          as: 'activeSubscription'
        }
      },
      {
        $lookup: {
          from: 'properties',
          let: { userId: '$_id' },
          pipeline: [
            { $match: { $expr: { $and: [ { $eq: ['$userId', '$$userId'] }, { $in: ['$status', ['approved', 'pending']] } ] } } }
          ],
          as: 'listings'
        }
      },
      {
        $addFields: {
          planName: {
            $ifNull: [{ $arrayElemAt: ['$activeSubscription.planDetails.name', 0] }, 'Basic']
          },
          totalListings: { $size: '$listings' },
          verifiedListings: {
            $size: {
              $filter: {
                input: '$listings',
                as: 'listing',
                cond: { $eq: ['$$listing.isVerified', true] }
              }
            }
          },
          expertLocalities: {
            $reduce: {
              input: '$listings.address.area',
              initialValue: [],
              in: {
                $cond: [
                  { $and: [ { $ne: ['$$this', null] }, { $not: { $in: ['$$this', '$$value'] } } ] },
                  { $concatArrays: ['$$value', ['$$this']] },
                  '$$value'
                ]
              }
            }
          },
          expertCities: {
            $reduce: {
              input: '$listings.address.city',
              initialValue: [],
              in: {
                $cond: [
                  { $and: [ { $ne: ['$$this', null] }, { $not: { $in: ['$$this', '$$value'] } } ] },
                  { $concatArrays: ['$$value', ['$$this']] },
                  '$$value'
                ]
              }
            }
          },
          propertyCategories: {
            $reduce: {
              input: '$listings.propertyCategory',
              initialValue: [],
              in: {
                $cond: [
                  { $and: [ { $ne: ['$$this', null] }, { $not: { $in: ['$$this', '$$value'] } } ] },
                  { $concatArrays: ['$$value', ['$$this']] },
                  '$$value'
                ]
              }
            }
          },
          memberSince: '$createdAt'
        }
      },
      {
        $project: {
          name: 1,
          phone: 1, // Will be protected in frontend for logged out users
          email: 1,
          address: 1,
          bio: 1,
          description: 1,
          languages: 1,
          specialization: 1,
          isVerified: 1,
          profileImage: 1,
          planName: 1,
          totalListings: 1,
          verifiedListings: 1,
          expertLocalities: 1,
          expertCities: 1,
          propertyCategories: 1,
          memberSince: 1,
          createdAt: 1,
          rating: 1,
          reviewCount: 1,
          dealsClosed: 1,
          responseRate: 1,
          activeSubscription: 1
        }
      }
    ]);
    
    if (!brokerData || brokerData.length === 0) {
      return res.status(404).json({ success: false, message: 'Broker not found' });
    }
    
    let broker = brokerData[0];
    
    if (!broker.activeSubscription || broker.activeSubscription.length === 0) {
      broker.isSubscriptionExpired = true;
      // SECURITY: the real number used to be sent back as `originalPhone`,
      // which defeated hiding it. Only the support number is returned now.
      broker.phone = settings.supportPhone || '+916304471791';
      broker.whatsapp = settings.supportWhatsapp || '+916304471791';
      delete broker.email;
    }
    // Internal subscription/payment records are not public.
    if (Array.isArray(broker.activeSubscription)) {
      broker.activeSubscription = broker.activeSubscription.map((s) => ({
        status: s.status,
        planDetails: s.planDetails ? { name: s.planDetails.name, tier: s.planDetails.tier } : undefined
      }));
    }

    res.json({ success: true, broker });
  } catch (error) {
    console.error('Error fetching broker profile:', error);
    res.status(500).json({ success: false, message: 'Server Error' });
  }
};

/**
 * Silent SOS — customer sends an emergency alert to admin (e.g. feeling
 * unsafe during a home visit). Never places a call; just notifies every
 * admin account (in-app + push, via the existing createNotification
 * pipeline) so someone sees it even if a specific admin is offline.
 */
export const sendEmergencyAlert = async (req, res) => {
  try {
    const userId = req.user._id;
    const { message, location } = req.body;

    if (!message || !message.trim()) {
      return res.status(400).json({ success: false, message: 'A message is required to send an alert' });
    }

    const user = await User.findById(userId).select('name phone');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const admins = await Admin.find({ role: { $in: ['admin', 'superadmin', 'super_admin'] } });

    const hasLocation = location && typeof location.lat === 'number' && typeof location.lng === 'number';
    // Keep this short — it's rendered inline (2-line clamp) in the foreground
    // toast, and the map link previously pushed it well past that, cutting
    // the customer's own message off mid-sentence. Location is still kept,
    // just moved into the notification's structured `data` instead of the
    // display text.
    const body = `${user.name} (${user.phone}): "${message.trim()}"`;

    await Promise.all(admins.map((admin) =>
      createNotification({
        userId: admin._id,
        userType: 'admin',
        type: 'customer_emergency',
        title: '🚨 Customer Emergency Alert',
        body,
        priority: 'high',
        data: hasLocation ? { location, mapUrl: `https://maps.google.com/?q=${location.lat},${location.lng}` } : {},
        // Without this the foreground toast's category badge falls back to
        // a literal "DEFAULT" — it reads pushData.type, not the top-level
        // `type` above (that one only labels the DB record).
        pushData: { type: 'customer_emergency' }
      }).catch((err) => console.error('[EmergencyAlert] notify admin failed:', err))
    ));

    res.status(200).json({ success: true, message: 'Emergency alert sent to admin' });
  } catch (error) {
    console.error('Send user emergency alert error:', error);
    res.status(500).json({ success: false, message: 'Failed to send emergency alert' });
  }
};
