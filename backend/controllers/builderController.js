import User from '../models/User.js';
import Property from '../models/Property.js';
import BuilderProjectDetails from '../models/BuilderProjectDetails.js';
import bcrypt from 'bcryptjs';

// @desc    Get all builders
// @route   GET /api/admin/builders
// @access  Private (Admin/Manager)
export const getBuilders = async (req, res) => {
  try {
    const builders = await User.find({ role: 'builder' }).sort({ createdAt: -1 });
    res.json({ success: true, builders });
  } catch (error) {
    console.error('Get Builders Error:', error);
    res.status(500).json({ success: false, message: 'Server error fetching builders' });
  }
};

// @desc    Get pending builders
// @route   GET /api/admin/builders/pending
// @access  Private (Admin/Manager)
export const getPendingBuilders = async (req, res) => {
  try {
    const builders = await User.find({ 
      role: 'builder',
      'builderProfile.approvalStatus': { $in: ['pending', null, undefined] } 
    }).sort({ createdAt: -1 });
    res.json({ success: true, builders });
  } catch (error) {
    console.error('Get Pending Builders Error:', error);
    res.status(500).json({ success: false, message: 'Server error fetching pending builders' });
  }
};

// @desc    Verify builder
// @route   PUT /api/admin/builders/:id/verify
// @access  Private (Admin/Manager)
export const verifyBuilder = async (req, res) => {
  try {
    const { status, message } = req.body;
    const builder = await User.findById(req.params.id);
    if (!builder || builder.role !== 'builder') {
      return res.status(404).json({ success: false, message: 'Builder not found' });
    }

    builder.builderProfile = {
      ...(builder.builderProfile ? builder.builderProfile.toObject() : {}),
      approvalStatus: status,
      verificationMessage: message || ''
    };

    await builder.save();
    res.json({ success: true, builder, message: `Builder ${status} successfully` });
  } catch (error) {
    console.error('Verify Builder Error:', error);
    res.status(500).json({ success: false, message: error.message || 'Server error verifying builder' });
  }
};

// @desc    Add new builder (from admin)
// @route   POST /api/admin/builders
// @access  Private (Admin/Manager)
export const addBuilder = async (req, res) => {
  try {
    const { name, email, phone, builderProfile } = req.body;
    
    if (!name || !phone) {
      return res.status(400).json({ success: false, message: 'Name and phone are required' });
    }

    // check if user already exists
    const query = [{ phone }];
    if (email) query.push({ email });
    const existingUser = await User.findOne({ $or: query });
    
    if (existingUser) {
      return res.status(400).json({ success: false, message: 'User with this phone or email already exists' });
    }

    const passwordHash = await bcrypt.hash(Math.random().toString(36), 10);
    
    const builder = new User({
      name,
      email: email || undefined,
      phone,
      role: 'builder',
      isVerified: true,
      password: passwordHash,
      builderProfile: builderProfile || {}
    });

    await builder.save();
    res.status(201).json({ success: true, builder, message: 'Builder created successfully' });
  } catch (error) {
    console.error('Add Builder Error:', error);
    res.status(500).json({ success: false, message: error.message || 'Server error creating builder' });
  }
};

// @desc    Update builder
// @route   PUT /api/admin/builders/:id
// @access  Private (Admin/Manager)
export const updateBuilder = async (req, res) => {
  try {
    const builder = await User.findById(req.params.id);
    if (!builder || builder.role !== 'builder') {
      return res.status(404).json({ success: false, message: 'Builder not found' });
    }

    builder.name = req.body.name || builder.name;
    if (req.body.email) builder.email = req.body.email;
    if (req.body.phone) builder.phone = req.body.phone;

    if (req.body.builderProfile) {
      builder.builderProfile = {
        ...(builder.builderProfile ? builder.builderProfile.toObject() : {}),
        ...req.body.builderProfile
      };
    }

    await builder.save();
    res.json({ success: true, builder, message: 'Builder updated successfully' });
  } catch (error) {
    console.error('Update Builder Error:', error);
    res.status(500).json({ success: false, message: error.message || 'Server error updating builder' });
  }
};

// @desc    Show/hide builder in the home-page "Popular builders" section
// @route   PUT /api/admin/builders/:id/popular   { isActive, order? }
// @access  Private (Admin/Manager)
export const setPopularBuilder = async (req, res) => {
  try {
    const builder = await User.findById(req.params.id).select('role popularBuilder').lean();
    if (!builder || builder.role !== 'builder') {
      return res.status(404).json({ success: false, message: 'Builder not found' });
    }

    const { isActive, order } = req.body;
    const popularBuilder = {
      isActive: Boolean(isActive),
      order: order !== undefined && order !== null && order !== ''
        ? Number(order) || 0
        : (builder.popularBuilder?.order || 0)
    };

    // updateOne avoids re-validating the whole user document.
    await User.updateOne({ _id: req.params.id }, { $set: { popularBuilder } });
    res.json({
      success: true,
      popularBuilder,
      message: popularBuilder.isActive ? 'Builder will show in Popular Builders' : 'Builder removed from Popular Builders'
    });
  } catch (error) {
    console.error('Set Popular Builder Error:', error);
    res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

// @desc    Delete builder
// @route   DELETE /api/admin/builders/:id
// @access  Private (Admin/Manager)
export const deleteBuilder = async (req, res) => {
  try {
    const builder = await User.findById(req.params.id);
    if (!builder || builder.role !== 'builder') {
      return res.status(404).json({ success: false, message: 'Builder not found' });
    }
    
    await User.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: 'Builder deleted successfully' });
  } catch (error) {
    console.error('Delete Builder Error:', error);
    res.status(500).json({ success: false, message: error.message || 'Server error deleting builder' });
  }
};

// @desc    Get public builder profile details & aggregate project stats
// @route   GET /api/public/builders/:id
// @access  Public
export const getPublicBuilderDetails = async (req, res) => {
  try {
    const builder = await User.findById(req.params.id).select('name email phone role builderProfile companyName createdAt');
    if (!builder) {
      return res.status(404).json({ success: false, message: 'Builder not found' });
    }

    // 1. Fetch all properties/projects by this builder
    const projects = await Property.find({
      $or: [{ userId: builder._id }, { partnerId: builder._id }],
      status: 'approved'
    }).populate('builderProjectDetails').lean();

    // 2. Extract operational cities list
    const cityList = [...new Set(projects.map(p => p.address?.city).filter(Boolean))];

    // 3. Categorize Projects into Ongoing vs Ready To Move
    let ongoingCount = 0;
    let readyToMoveCount = 0;

    const formattedProjects = projects.map(p => {
      const bpd = p.builderProjectDetails || {};
      const statusText = String(bpd.possessionStatus || p.dynamicData?.availabilityStatus || p.dynamicData?.possessionStatus || p.possessionStatus || '').toLowerCase();
      
      let isReadyToMove = statusText.includes('ready') || statusText.includes('delivered') || statusText.includes('completed');
      if (isReadyToMove) {
        readyToMoveCount++;
      } else {
        ongoingCount++;
      }

      // priceRange is derived from Step 4 unit pricing (Step 8 floor plans no
      // longer carry a price of their own).
      let rawPrice = p.startingPrice || p.minPrice || p.priceRange?.min || p.buyDetails?.expectedPrice || p.dynamicData?.price || p.dynamicData?.expectedPrice || p.dynamicData?.minPrice || p.expectedPrice || null;

      if (!rawPrice && p.dynamicData?.floorPlans && p.dynamicData.floorPlans.length > 0) {
        const prices = p.dynamicData.floorPlans.map(fp => Number(fp.price)).filter(val => !isNaN(val) && val > 0);
        if (prices.length > 0) {
          rawPrice = Math.min(...prices);
        }
      }

      let formattedPriceStr = 'Contact for Price';
      if (rawPrice && !isNaN(Number(rawPrice))) {
        const num = Number(rawPrice);
        if (num >= 10000000) {
          formattedPriceStr = `₹ ${(num / 10000000).toFixed(2)} Cr`;
        } else if (num >= 100000) {
          formattedPriceStr = `₹ ${(num / 100000).toFixed(2)} Lac`;
        } else {
          formattedPriceStr = `₹ ${num.toLocaleString('en-IN')}`;
        }
      }

      return {
        _id: p._id,
        propertyName: p.propertyName || p.projectName,
        propertyType: p.propertyType || p.propertyCategory,
        city: p.address?.city || '',
        area: p.address?.area || p.address?.district || '',
        fullAddress: p.address?.fullAddress || '',
        status: isReadyToMove ? 'Ready to move' : 'Ongoing',
        possessionYear: bpd.possessionYear || p.dynamicData?.possessionYear || p.expectedBy || '2027',
        possessionText: isReadyToMove 
          ? `Ready to move since ${bpd.possessionYear || '2026'}`
          : `Possession in ${bpd.possessionYear || p.dynamicData?.possessionYear || '2028'}`,
        startingPrice: rawPrice,
        priceRangeText: p.dynamicPriceText || formattedPriceStr,
        coverImage: p.coverImage || p.logo || p.propertyImages?.[0] || 'https://images.pexels.com/photos/34590984/pexels-photo-34590984.jpeg',
        logo: p.logo || builder.builderProfile?.logo || builder.builderProfile?.brandLogo || '',
        bhkText: p.bhk ? `${p.bhk} BHK` : (p.dynamicData?.bedrooms ? `${p.dynamicData.bedrooms} BHK` : 'Apartment'),
        constructionQualityRating: bpd.ratings?.constructionQuality || 4.5
      };
    });

    const profileActive = Number(builder.builderProfile?.activeProjects) || 0;
    const profileCompleted = Number(builder.builderProfile?.completedProjects) || 0;
    const profileTotal = profileActive + profileCompleted;
    const totalProjects = formattedProjects.length;

    const currentYear = new Date().getFullYear();
    const estYear = builder.builderProfile?.establishedYear;
    const computedExp = estYear && estYear <= currentYear ? currentYear - estYear : 0;
    const industryExperience = builder.builderProfile?.experienceYears || builder.builderProfile?.experience || computedExp || 5;

    res.json({
      success: true,
      builder: {
        _id: builder._id,
        name: builder.name || builder.companyName || 'Builder',
        companyName: builder.companyName || builder.builderProfile?.companyName || builder.name,
        phone: builder.phone || builder.builderProfile?.phone || '',
        officeAddress: builder.builderProfile?.officeAddress || '',
        logo: builder.builderProfile?.logo || builder.builderProfile?.brandLogo || '',
        coverImage: builder.builderProfile?.coverImage || builder.builderProfile?.banner || '',
        description: builder.builderProfile?.description || builder.builderProfile?.about || '',
        experienceYears: industryExperience,
        kycStatus: builder.builderProfile?.approvalStatus || 'verified',
        stats: {
          totalProjects: totalProjects,
          profileTotal: profileTotal,
          profileActive: profileActive,
          profileCompleted: profileCompleted,
          listedProjects: formattedProjects.length,
          ongoingProjects: ongoingCount,
          readyToMoveProjects: readyToMoveCount,
          totalCities: cityList.length,
          cityList
        },
        projects: formattedProjects
      }
    });
  } catch (error) {
    console.error('Get Public Builder Details Error:', error);
    res.status(500).json({ success: false, message: 'Server error fetching builder details' });
  }
};

// @desc    Get all public builders
// @route   GET /api/public/builders
// @access  Public
export const getPublicBuilders = async (req, res) => {
  try {
    const { locality, city } = req.query;
    const targetLocality = (locality || city || '').trim().toLowerCase();

    // Only builders the admin has picked (Admin → Builders → "Popular" toggle).
    const builders = await User.find({
      role: 'builder',
      'popularBuilder.isActive': true,
      'builderProfile.approvalStatus': { $ne: 'rejected' }
    }).select('name companyName builderProfile popularBuilder createdAt').lean();
    
    const buildersWithStats = await Promise.all(builders.map(async (builder) => {
      // Find all approved properties for this builder (as owner userId or partnerId)
      const projects = await Property.find({
        $or: [{ userId: builder._id }, { partnerId: builder._id }],
        status: 'approved'
      }).populate('builderProjectDetails').lean();

      // Extract unique cities with approved properties
      const cities = [...new Set(projects.map(p => p.address?.city).filter(Boolean))];

      const profileActive = Number(builder.builderProfile?.activeProjects) || 0;
      const profileCompleted = Number(builder.builderProfile?.completedProjects) || 0;
      const profileTotal = profileActive + profileCompleted;
      const totalProjects = projects.length;

      let ongoingCount = 0;
      let readyCount = 0;

      projects.forEach(p => {
        const bpd = p.builderProjectDetails || {};
        const statusText = String(bpd.possessionStatus || p.dynamicData?.availabilityStatus || p.dynamicData?.possessionStatus || p.possessionStatus || '').toLowerCase();
        const isReadyToMove = statusText.includes('ready') || statusText.includes('delivered') || statusText.includes('completed');
        if (isReadyToMove) {
          readyCount++;
        } else {
          ongoingCount++;
        }
      });

      // Check if builder has projects in the requested locality / city
      let localProjectsCount = 0;
      if (targetLocality && targetLocality !== 'all') {
        localProjectsCount = projects.filter(p => {
          const c = (p.address?.city || '').toLowerCase();
          const a = (p.address?.area || p.address?.district || '').toLowerCase();
          return c.includes(targetLocality) || targetLocality.includes(c) || a.includes(targetLocality);
        }).length;
      }

      return {
        _id: builder._id,
        name: builder.name,
        companyName: builder.companyName || builder.builderProfile?.companyName || builder.name,
        profile: builder.builderProfile,
        popularOrder: builder.popularBuilder?.order || 0,
        brandLogo: builder.builderProfile?.brandLogo || builder.builderProfile?.logo || '',
        stats: {
          ongoingProjects: ongoingCount,
          readyToMoveProjects: readyCount,
          cities: cities.length,
          cityList: cities,
          totalProjects: totalProjects,
          localProjectsCount: localProjectsCount
        }
      };
    }));

    // Sort:
    // 1. If locality filter is provided, builders with projects in that locality first
    // 2. Admin-set display order (lower first)
    // 3. Builders with live approved properties first
    // 4. Builders with more total projects first
    // 5. Approved builders first
    buildersWithStats.sort((a, b) => {
      if (targetLocality && targetLocality !== 'all') {
        if (b.stats.localProjectsCount !== a.stats.localProjectsCount) {
          return b.stats.localProjectsCount - a.stats.localProjectsCount;
        }
      }
      if (a.popularOrder !== b.popularOrder) {
        return a.popularOrder - b.popularOrder;
      }
      const aHasProps = a.stats.cityList.length > 0 ? 1 : 0;
      const bHasProps = b.stats.cityList.length > 0 ? 1 : 0;
      if (bHasProps !== aHasProps) {
        return bHasProps - aHasProps;
      }
      if (b.stats.totalProjects !== a.stats.totalProjects) {
        return b.stats.totalProjects - a.stats.totalProjects;
      }
      const aApproved = a.profile?.approvalStatus === 'approved' ? 1 : 0;
      const bApproved = b.profile?.approvalStatus === 'approved' ? 1 : 0;
      return bApproved - aApproved;
    });

    res.json({ success: true, builders: buildersWithStats });
  } catch (error) {
    console.error('Get Public Builders Error:', error);
    res.status(500).json({ success: false, message: 'Server error fetching public builders' });
  }
};
