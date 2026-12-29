import emailService from '../services/emailService.js';
import notificationService from '../services/notificationService.js';
import Admin from '../models/Admin.js';
import User from '../models/User.js';
import Partner from '../models/Partner.js';
import Otp from '../models/Otp.js';
import Manager from '../models/Manager.js';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import smsService from '../utils/smsService.js';
import { generateOtp, skipsOtpSms, otpMatches } from '../utils/otp.js';

// Phone/OTP must be plain strings — objects like {"$ne": null} would otherwise
// be passed into Mongo queries (NoSQL injection).
const asStr = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
import referralService from '../services/referralService.js';
import { uploadToCloudinary, deleteFromCloudinary, uploadBase64ToCloudinary } from '../utils/cloudinary.js';

const generateToken = (id, role) => {
  return jwt.sign({ id, role }, process.env.JWT_SECRET, {
    expiresIn: '30d',
  });
};

const setTokenCookie = (res, token, req) => {
  const isLocal = req.headers.host?.includes('localhost') || 
                  req.headers.host?.includes('127.0.0.1') || 
                  req.headers.host?.includes('192.168.') || 
                  req.headers.host?.includes('10.') || 
                  req.headers.host?.includes('172.');
  const secure = process.env.NODE_ENV === 'production' && !isLocal;
  res.cookie('token', token, {
    httpOnly: true,
    secure: secure,
    sameSite: secure ? 'none' : 'lax',
    maxAge: 30 * 24 * 60 * 60 * 1000 // 30 days
  });
};

export const sendOtp = async (req, res) => {
  try {
    const { type, role = 'user' } = req.body; // type: 'login' or 'register'
    const phone = asStr(req.body.phone);

    if (!phone) {
      return res.status(400).json({ message: 'Phone number is required' });
    }

    let user;
    let Model = role === 'partner' ? Partner : User;

    // FOR LOGIN: Check if user exists BEFORE sending OTP
    if (type === 'login') {
      user = await Model.findOne({ phone });
      if (!user) {
        // User doesn't exist - don't send OTP
        if (role === 'partner') {
          return res.status(404).json({ message: 'Partner account not found. Please register first.' });
        }
        return res.status(404).json({
          message: 'Account not found. Please create an account first.',
          requiresRegistration: true
        });
      }
    }

    // FOR REGISTER: Check if user already exists
    if (type === 'register') {
      user = await Model.findOne({ phone });
      if (user) {
        return res.status(409).json({
          message: 'Account already exists. Please login instead.',
          requiresLogin: true
        });
      }
    }

    const otp = generateOtp(phone);
    const otpExpires = Date.now() + 10 * 60 * 1000; // 10 minutes

    if (user) {
      user.otp = otp;
      user.otpExpires = otpExpires;
      await user.save();
    } else {
      // Store in Otp collection for new/unregistered users
      await Otp.findOneAndUpdate(
        { phone },
        { phone, otp, expiresAt: otpExpires, tempData: { role, type } },
        { upsert: true, new: true }
      );
    }

    // Send real OTP via SMSIndiaHub
    const smsResponse = skipsOtpSms(phone)
      ? { success: true }
      : await smsService.sendOTP(phone, otp, `${type || 'auth'}/verification`);
    if (!smsResponse.success) {
      console.error(`❌ [SMS] Failed to send OTP to ******${phone.slice(-4)}:`, smsResponse.error);
      return res.status(502).json({ message: 'We could not send the OTP. Please try again.' });
    }

    res.status(200).json({
      message: 'OTP sent successfully',
      expiresIn: 600 // 10 minutes in seconds
    });
  } catch (error) {
    console.error('Send OTP Error:', error);
    res.status(500).json({ message: 'Server error sending OTP' });
  }
};

export const sendEnquiryOtp = async (req, res) => {
  try {
    const phone = asStr(req.body.phone);

    if (!phone) {
      return res.status(400).json({ message: 'Phone number is required' });
    }

    let user = await User.findOne({ phone });
    let type = user ? 'login' : 'register';

    const otp = generateOtp(phone);
    const otpExpires = Date.now() + 10 * 60 * 1000; // 10 minutes

    if (user) {
      user.otp = otp;
      user.otpExpires = otpExpires;
      await user.save();
    } else {
      // Store in Otp collection for new/unregistered users
      await Otp.findOneAndUpdate(
        { phone },
        { phone, otp, expiresAt: otpExpires, tempData: { role: 'user', type: 'register' } },
        { upsert: true, new: true }
      );
    }

    // Send real OTP via SMSIndiaHub
    const smsResponse = skipsOtpSms(phone)
      ? { success: true }
      : await smsService.sendOTP(phone, otp, 'enquiry');
    if (!smsResponse.success) {
      console.error(`❌ [SMS] Failed to send Enquiry OTP to ******${phone.slice(-4)}:`, smsResponse.error);
      return res.status(502).json({ message: 'We could not send the OTP. Please try again.' });
    }

    res.status(200).json({
      message: 'OTP sent successfully',
      type,
      expiresIn: 600
    });
  } catch (error) {
    console.error('Send Enquiry OTP Error:', error);
    res.status(500).json({ message: 'Server error sending OTP' });
  }
};

export const registerPartner = async (req, res) => {
  try {
    const {
      full_name,
      email,
      phone,
      owner_name,
      aadhaar_number,
      aadhaar_front,
      aadhaar_back,
      pan_number,
      pan_card_image,
      owner_address,
      termsAccepted
    } = req.body;

    // Extract URLs if fields are objects (for backward and forward compatibility)
    const getUrl = (val) => (val && typeof val === 'object' ? val.url : val);

    const aadhaarFrontUrl = getUrl(aadhaar_front);
    const aadhaarBackUrl = getUrl(aadhaar_back);
    const panImageUrl = getUrl(pan_card_image);

    // Validation
    if (!full_name || !email || !phone) {
      return res.status(400).json({ message: 'Name, email, and phone are required' });
    }

    if (!owner_name || !aadhaar_number || !aadhaarFrontUrl || !aadhaarBackUrl) {
      return res.status(400).json({ message: 'Owner details and Aadhaar documents are required' });
    }

    if (!pan_number || !panImageUrl) {
      return res.status(400).json({ message: 'PAN details are required' });
    }

    if (!owner_address || !owner_address.street || !owner_address.city || !owner_address.state || !owner_address.zipCode) {
      return res.status(400).json({ message: 'Complete address is required' });
    }

    if (!termsAccepted) {
      return res.status(400).json({ message: 'You must accept terms and conditions' });
    }

    // Check if partner already exists
    const existingPartner = await Partner.findOne({ $or: [{ email }, { phone }] });
    if (existingPartner) {
      return res.status(409).json({ message: 'Partner with this email or phone already exists' });
    }

    // Generate random password for partner (they'll login via OTP)
    const randomPassword = Math.random().toString(36).slice(-8);
    const passwordHash = await bcrypt.hash(randomPassword, 10);

    // Create Partner directly with pending approval
    const newPartner = new Partner({
      name: full_name,
      email,
      phone,
      password: passwordHash,
      role: 'partner',
      isPartner: true,
      partnerApprovalStatus: 'pending',
      isVerified: false,
      ownerName: owner_name,
      aadhaarNumber: aadhaar_number,
      aadhaarFront: aadhaarFrontUrl,
      aadhaarBack: aadhaarBackUrl,
      panNumber: pan_number,
      panCardImage: panImageUrl,
      address: {
        street: owner_address.street,
        city: owner_address.city,
        state: owner_address.state,
        zipCode: owner_address.zipCode,
        country: owner_address.country || 'India',
        coordinates: owner_address.coordinates || {}
      },
      termsAccepted
    });

    await newPartner.save();

    // Send notification to admins
    const admins = await Admin.find({ role: { $in: ['admin', 'superadmin'] } });
    for (const admin of admins) {
      notificationService.sendToUser(
        admin._id,
        {
          title: 'New Partner Registration',
          body: `${full_name} has registered as a partner and is pending approval.`
        },
        { type: 'partner_registration', partnerId: newPartner._id },
        'admin'
      ).catch(err => console.error('Failed to notify admin:', err));
    }

    // Send welcome email to partner
    if (email) {
      emailService.sendPartnerRegistrationEmail(newPartner).catch(err =>
        console.error('Failed to send partner registration email:', err)
      );
    }

    res.status(201).json({
      success: true,
      message: 'Registration successful! Your account is pending admin approval. You can login once approved.',
      partner: {
        id: newPartner._id,
        name: newPartner.name,
        email: newPartner.email,
        phone: newPartner.phone,
        partnerApprovalStatus: newPartner.partnerApprovalStatus
      }
    });

  } catch (error) {
    console.error('Register Partner Error:', error);
    if (error.code === 11000) {
      return res.status(409).json({ message: 'Email or Phone already exists' });
    }
    res.status(500).json({ message: 'Server error during registration' });
  }
};

export const verifyOtp = async (req, res) => {
  try {
    // ... (existing verification logic)
    const { name, email, role = 'user', referralCode } = req.body;
    const phone = asStr(req.body.phone);
    const otp = asStr(req.body.otp);

    // SECURITY: both must be present. Previously, omitting `otp` for an account
    // with no pending OTP made `undefined !== undefined` false and
    // `undefined < Date.now()` false — logging in as ANY phone number.
    if (!phone || !otp) {
      return res.status(400).json({ message: 'Phone number and OTP are required' });
    }

    // Select Model based on Role
    let Model = role === 'partner' ? Partner : User;

    // 1. Check if it's an existing user (Login Flow)
    let user = await Model.findOne({ phone }).select('+otp +otpExpires');
    let isRegistration = false;

    if (user) {
      if (user.isBlocked) {
        return res.status(403).json({
          message: 'Your account has been blocked by admin. Please contact support.',
          isBlocked: true
        });
      }
      if (!user.otp || !user.otpExpires) {
        return res.status(400).json({ message: 'No OTP requested for this number. Please request a new OTP.' });
      }
      if (!otpMatches(user.otp, otp)) {
        return res.status(400).json({ message: 'Invalid OTP' });
      }
      if (new Date(user.otpExpires).getTime() < Date.now()) {
        return res.status(400).json({ message: 'OTP has expired' });
      }
      user.otp = undefined;
      user.otpExpires = undefined;
    } else {
      // ... (existing registration logic)
      if (role === 'partner') {
        return res.status(404).json({ message: 'Partner not found. Please use partner registration.' });
      }
      const otpRecord = await Otp.findOne({ phone });
      if (!otpRecord) {
        return res.status(400).json({ message: 'Invalid request or OTP expired. Please request OTP again.' });
      }
      if (!otpMatches(otpRecord.otp, otp)) {
        return res.status(400).json({ message: 'Invalid OTP' });
      }
      // The TTL index only sweeps about once a minute; enforce expiry here too.
      if (new Date(otpRecord.expiresAt).getTime() < Date.now()) {
        return res.status(400).json({ message: 'OTP has expired' });
      }
      if (otpRecord.tempData && otpRecord.tempData.role && otpRecord.tempData.role !== role) {
        return res.status(400).json({ message: 'Invalid role context.' });
      }

      // Check if this was a LOGIN attempt but user doesn't exist
      if (otpRecord.tempData?.type === 'login') {
        await Otp.deleteOne({ phone });
        return res.status(404).json({
          message: 'Account not found. Please create an account first.',
          requiresRegistration: true
        });
      }

      // REGISTRATION FLOW - Name is required
      if (!name) {
        return res.status(400).json({ message: 'Name is required for registration.' });
      }
      if (email) {
        const emailExists = await Model.findOne({ email });
        if (emailExists) return res.status(409).json({ message: 'Email already exists.' });
      }

      // Determine registration role
      const finalRole = ['owner', 'broker', 'builder'].includes(role) ? role : 'user';

      const newUserObj = {
        name,
        phone,
        email,
        role: finalRole,
        isVerified: true,
        password: await bcrypt.hash(Math.random().toString(36), 10)
      };

      if (finalRole === 'builder') {
        newUserObj.builderProfile = {
          companyName: req.body.companyName || '',
          officeAddress: req.body.officeAddress || '',
          cinNumber: req.body.cinNumber || '',
          reraRegistrationNumber: req.body.reraRegistrationNumber || '',
          reraCertificate: req.body.reraCertificate || '',
          gstNumber: req.body.gstNumber || '',
          gstCertificate: req.body.gstCertificate || '',
          companyRegistrationCertificate: req.body.companyRegistrationCertificate || '',
          description: req.body.description || '',
          establishedYear: req.body.establishedYear || null,
          brandLogo: req.body.brandLogo || '',
          activeProjects: req.body.activeProjects || 0,
          completedProjects: req.body.completedProjects || 0,
          awards: req.body.awards || []
        };
      }

      user = new User(newUserObj);
      isRegistration = true;
      await Otp.deleteOne({ phone });
    }

    // Save/Update User
    if (isRegistration || (role === 'user' && (name || email))) {
      // ... (update name/email logic)
      if (name) user.name = name;
      if (email) {
        if (email !== user.email) {
          const emailExists = await Model.findOne({ email, _id: { $ne: user._id } });
          if (emailExists) return res.status(409).json({ message: 'Email already in use.' });
          user.email = email;
        }
      }
      user.isVerified = true;
    }

    // ... (partner check logic)

    await user.save();

    // NOTIFICATION & EMAIL TRIGGERS (USER REGISTRATION)
    if (isRegistration && role === 'user') {
      // Send Welcome Email
      if (user.email) {
        emailService.sendUserWelcomeEmail(user).catch(err => console.error('Failed to send welcome email:', err));
      }

      // Send Welcome Notification (Stored + Push if token exists later)
      notificationService.sendToUser(user._id, {
        title: 'Welcome aboard!',
        body: 'Find your perfect stay today.'
      }, { type: 'welcome' }, 'user').catch(err => console.error('Failed to send welcome notification:', err));

      // REFERRAL: Process Signup Referral
      if (referralCode) {
        // Run in background to not block response
        referralService.processReferralSignup(user, referralCode).catch(err => console.error('Referral Signup Error:', err));
      }

      // REFERRAL: Auto-generate code for new user
      referralService.generateCodeForUser(user).catch(err => console.error('Code Gen Error:', err));

    }

    const token = generateToken(user._id, user.role);
    setTokenCookie(res, token, req);
    res.status(200).json({
      message: isRegistration ? 'Registration successful' : 'Login successful',
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        isPartner: user.isPartner || (role === 'partner'),
        partnerApprovalStatus: user.partnerApprovalStatus,
        profileImage: user.profileImage,
        isVip: user.isVip || false,
        vipExpiry: user.vipExpiry || null,
        builderProfile: user.builderProfile
      }
    });

  } catch (error) {
    console.error('Verify OTP Error:', error);
    res.status(500).json({ message: 'Server error verifying OTP' });
  }
};

// ... (registerPartner)

export const verifyPartnerOtp = async (req, res) => {
  try {
    const phone = asStr(req.body.phone);
    const otp = asStr(req.body.otp);

    if (!phone || !otp) {
      return res.status(400).json({ message: 'Phone and OTP are required' });
    }

    // 1. Check OTP in Otp collection
    const otpRecord = await Otp.findOne({ phone });

    if (!otpRecord) {
      return res.status(400).json({ message: 'Invalid request or OTP expired. Please register again.' });
    }

    if (!otpMatches(otpRecord.otp, otp)) {
      return res.status(400).json({ message: 'Invalid OTP' });
    }

    if (otpRecord.expiresAt < Date.now()) {
      return res.status(400).json({ message: 'OTP has expired' });
    }

    // 2. Find existing Partner (they were saved during registration)
    const partner = await Partner.findOne({ phone });
    if (!partner) {
      return res.status(404).json({ message: 'Partner registration not found. Please register again.' });
    }

    if (partner.isBlocked) {
      return res.status(403).json({
        message: 'Your account has been blocked by admin. Please contact support.',
        isBlocked: true
      });
    }

    if (partner.isVerified) {
      // Optional: allow re-verification or just proceed
    }

    // 3. Update Partner as Verified
    partner.isVerified = true;
    await partner.save();

    // 4. Cleanup OTP
    await Otp.deleteOne({ phone });

    // NOTIFICATION & EMAIL TRIGGERS (PARTNER REGISTRATION)
    if (partner.email) {
      emailService.sendPartnerRegistrationEmail(partner).catch(err => console.error('Failed to send partner confirmation email:', err));
    }

    // Notify Admins
    const admins = await Admin.find({ role: { $in: ['admin', 'superadmin'] } });
    for (const admin of admins) {
      notificationService.sendToUser(
        admin._id,
        {
          title: `New Partner Registration: ${partner.name}`,
          body: 'Review needed.'
        },
        { type: 'partner_registration', partnerId: partner._id },
        'admin' // Assuming sendToUser handles 'admin' type correctly
      ).catch(err => console.error('Failed to notify admin:', err));
    }

    const token = generateToken(partner._id, partner.role);
    setTokenCookie(res, token, req);
    res.status(200).json({
      success: true,
      message: 'Partner registration completed successfully.',
      token,
      user: {
        id: partner._id,
        name: partner.name,
        email: partner.email,
        phone: partner.phone,
        role: partner.role,
        isPartner: partner.isPartner,
        partnerApprovalStatus: partner.partnerApprovalStatus,
        profileImage: partner.profileImage
      }
    });

  } catch (error) {
    console.error('Verify Partner OTP Error:', error);
    if (error.code === 11000) {
      return res.status(409).json({ message: 'Email or Phone already exists for this role.' });
    }
    res.status(500).json({ message: 'Server error verifying partner OTP' });
  }
};

/**
 * @desc    Admin Login with Email & Password
 * @route   POST /api/auth/admin/login
 * @access  Public
 */
export const adminLogin = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
      return res.status(400).json({ message: 'Email and password are required' });
    }

    const admin = await Admin.findOne({ email: email.trim().toLowerCase() }).select('+password');

    if (!admin) {
      return res.status(401).json({ message: 'Invalid admin credentials' });
    }

    if (!admin.isActive) {
      return res.status(403).json({ message: 'Admin account is deactivated' });
    }

    const isMatched = await bcrypt.compare(password, admin.password);
    if (!isMatched) {
      return res.status(401).json({ message: 'Invalid admin credentials' });
    }

    admin.lastLogin = new Date();
    await admin.save();

    const token = generateToken(admin._id, admin.role);
    setTokenCookie(res, token, req);
    res.status(200).json({
      message: 'Admin login successful',
      token,
      user: {
        id: admin._id,
        name: admin.name,
        email: admin.email,
        phone: admin.phone,
        role: admin.role,
        profileImage: admin.profileImage
      }
    });

  } catch (error) {
    console.error('Admin Login Error:', error);
    res.status(500).json({ message: 'Server error during admin login' });
  }
};

/**
 * @desc    Get Current User/Admin/Partner Profile
 * @route   GET /api/auth/me
 * @access  Private
 */
export const getMe = async (req, res) => {
  try {
    // req.user is already populated by authMiddleware (which checks User, Partner, Admin)
    const user = req.user;

    if (!user) {
      return res.status(401).json({ message: 'User not found' });
    }

    res.status(200).json({
      success: true,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        isPartner: user.isPartner || false,
        partnerApprovalStatus: user.partnerApprovalStatus,
        address: user.address,
        profileImage: user.profileImage,
        partnerSince: user.partnerSince,
        createdAt: user.createdAt,
        isVip: user.isVip || false,
        vipExpiry: user.vipExpiry || null,
        builderProfile: user.builderProfile
      }
    });
  } catch (error) {
    console.error('Get Me Error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

/**
 * @desc    Update User Profile
 * @route   PUT /api/auth/update-profile
 * @access  Private
 */
export const updateProfile = async (req, res) => {
  try {
    const { name, email, phone, address, profileImage, profileImagePublicId } = req.body;
    const currentUser = req.user; // From middleware

    // Determine Model based on role
    let Model = currentUser.role === 'partner' ? Partner : User;
    if (['admin', 'superadmin'].includes(currentUser.role)) {
      // Admins use updateAdminProfile usually, but if they hit this:
      Model = Admin;
    } else if (currentUser.role === 'manager') {
      Model = Manager;
    }

    let user = await Model.findById(currentUser._id);

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    // Update fields if provided (email & phone are read-only primary credentials)
    if (name) user.name = name;

    if (address) {
      user.address = {
        street: address.street !== undefined ? address.street : (user.address?.street || ''),
        city: address.city !== undefined ? address.city : (user.address?.city || ''),
        state: address.state !== undefined ? address.state : (user.address?.state || ''),
        zipCode: address.zipCode !== undefined ? address.zipCode : (user.address?.zipCode || ''),
        country: address.country !== undefined ? address.country : (user.address?.country || 'India'),
        area: address.area !== undefined ? address.area : (user.address?.area || ''),
        houseNo: address.houseNo !== undefined ? address.houseNo : (user.address?.houseNo || ''),
        landmark: address.landmark !== undefined ? address.landmark : (user.address?.landmark || ''),
        coordinates: {
          lat: address.coordinates?.lat || user.address?.coordinates?.lat,
          lng: address.coordinates?.lng || user.address?.coordinates?.lng
        }
      };
    }

    if (profileImage !== undefined) user.profileImage = profileImage;
    if (profileImagePublicId !== undefined) user.profileImagePublicId = profileImagePublicId;

    if (req.body.bio !== undefined) user.bio = req.body.bio;
    if (req.body.languages !== undefined) user.languages = Array.isArray(req.body.languages) ? req.body.languages : (req.body.languages ? req.body.languages.split(',').map(s => s.trim()) : []);
    if (req.body.specialization !== undefined) user.specialization = Array.isArray(req.body.specialization) ? req.body.specialization : (req.body.specialization ? req.body.specialization.split(',').map(s => s.trim()) : []);

    // SECURITY: isVip / vipExpiry are NOT user-editable — they are set only by
    // the paid VIP purchase flow (vipController). Accepting them here let any
    // user grant themselves VIP for free.

    if (req.body.builderProfile && user.role === 'builder') {
      const { approvalStatus, verificationMessage, ...safeBuilderProfile } = req.body.builderProfile;
      user.builderProfile = {
        ...(user.builderProfile ? user.builderProfile.toObject() : {}),
        ...safeBuilderProfile,
        approvalStatus: 'pending' // Force pending on update so admin re-verifies
      };
    }

    await user.save();

    res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        isPartner: user.isPartner || false,
        address: user.address,
        profileImage: user.profileImage,
        partnerSince: user.partnerSince,
        createdAt: user.createdAt,
        isVip: user.isVip || false,
        vipExpiry: user.vipExpiry || null,
        builderProfile: user.builderProfile
      }
    });

  } catch (error) {
    console.error('Update Profile Error:', error);
    res.status(500).json({ message: 'Server error updating profile' });
  }
};

/**
 * @desc    Update Admin Profile
 * @route   PUT /api/auth/admin/update-profile
 * @access  Private (Admin/Superadmin)
 */
export const updateAdminProfile = async (req, res) => {
  // ... (Keep existing implementation)
  try {
    if (!req.user || !['admin', 'superadmin'].includes(req.user.role)) {
      return res.status(403).json({ message: 'Only admins can update this profile' });
    }

    const { name, email, phone } = req.body;

    const admin = await Admin.findById(req.user.id);
    if (!admin) {
      return res.status(404).json({ message: 'Admin not found' });
    }

    if (name) {
      admin.name = name;
    }

    if (email && email !== admin.email) {
      const existingEmail = await Admin.findOne({ email, _id: { $ne: admin._id } });
      if (existingEmail) {
        return res.status(409).json({ message: 'Email already in use' });
      }
      admin.email = email;
    }

    if (phone && phone !== admin.phone) {
      const existingPhone = await Admin.findOne({ phone, _id: { $ne: admin._id } });
      if (existingPhone) {
        return res.status(409).json({ message: 'Phone number already in use' });
      }
      admin.phone = phone;
    }

    await admin.save();

    res.status(200).json({
      success: true,
      admin: {
        id: admin._id,
        name: admin.name,
        email: admin.email,
        phone: admin.phone,
        role: admin.role,
        profileImage: admin.profileImage
      }
    });
  } catch (error) {
    console.error('Update Admin Profile Error:', error);
    res.status(500).json({ message: 'Server error updating admin profile' });
  }
};


/**
 * @desc    Update FCM Token for Push Notifications
 * @route   PUT /api/auth/update-fcm
 * @access  Private
 */
export const updateFcmToken = async (req, res) => {
  try {
    const { fcmToken, platform = 'web' } = req.body; // Default platform to 'web'
    if (!fcmToken) return res.status(400).json({ message: 'fcmToken is required' });

    const user = req.user; // From middleware (User, Partner, or Admin)

    if (!user) return res.status(404).json({ message: 'User not found' });

    // Ensure fcmTokens object exists
    if (!user.fcmTokens) {
      user.fcmTokens = { app: null, web: null };
    }

    // Determine platform and update (default to 'web' if not 'app')
    const targetPlatform = platform === 'app' ? 'app' : 'web';
    user.fcmTokens[targetPlatform] = fcmToken;

    // Use markModified if user is a Mongoose document to ensure nested object update is tracked
    if (typeof user.markModified === 'function') {
      user.markModified('fcmTokens');
    }

    await user.save();

    res.json({
      success: true,
      message: `FCM Token updated successfully for ${targetPlatform}`,
      platform: targetPlatform
    });
  } catch (error) {
    console.error('Update FCM Token Error:', error);
    res.status(500).json({ message: 'Server error updating FCM token' });
  }
};

/**
 * @desc    Upload Documents (Partner Registration)
 * @route   POST /api/auth/partner/upload-docs
 * @access  Public
 */
export const uploadDocs = async (req, res) => {
  try {
    console.log(`[Upload Docs] Received ${req.files ? req.files.length : 0} files`);

    if (!req.files || !req.files.length) {
      return res.status(400).json({ message: 'No documents provided' });
    }

    const uploadPromises = req.files.map(file =>
      uploadToCloudinary(file.path, 'partner-documents')
    );

    const results = await Promise.all(uploadPromises);

    const files = results.map(result => ({
      url: result.url,
      publicId: result.publicId
    }));

    console.log(`[Upload Docs] Successfully uploaded ${files.length} documents`);

    res.json({ success: true, files });
  } catch (error) {
    console.error('Upload Docs Error:', error);
    res.status(500).json({ message: error.message || 'Upload failed' });
  }
};

/**
 * @desc    Delete Document from Cloudinary
 * @route   POST /api/auth/partner/delete-doc
 * @access  Public
 */
export const deleteDoc = async (req, res) => {
  try {
    const { publicId } = req.body;

    if (typeof publicId !== 'string' || !publicId) {
      return res.status(400).json({ message: 'Public ID is required' });
    }

    // SECURITY: this route is public (used during partner sign-up, before
    // login). Without this check anyone could delete ANY file in the
    // Cloudinary account — property photos, KYC scans, reels — by public id.
    if (!publicId.startsWith('get-right-home/partner-documents/') || publicId.includes('..')) {
      return res.status(403).json({ message: 'Not allowed to delete this file' });
    }

    const result = await deleteFromCloudinary(publicId);
    res.json(result);
  } catch (error) {
    console.error('Delete Doc Error:', error);
    res.status(500).json({ message: error.message || 'Delete failed' });
  }
};

/**
 * @desc    Upload Documents via Base64 (Flutter Camera)
 * @route   POST /api/auth/partner/upload-docs-base64
 * @access  Public
 */
export const uploadDocsBase64 = async (req, res) => {
  try {
    const { images } = req.body; // Array of {base64, mimeType, fileName}

    console.log(`[Upload Docs Base64] Received ${images ? images.length : 0} images`);

    if (!images || !Array.isArray(images) || images.length === 0) {
      return res.status(400).json({ message: 'No images provided' });
    }

    const uploadPromises = images.map(async (img, index) => {
      if (!img.base64) {
        throw new Error(`Image ${index + 1} missing base64 data`);
      }

      // Generate unique publicId if fileName provided
      const publicId = img.fileName
        ? `${Date.now()}-${img.fileName.replace(/\.[^/.]+$/, '')}`
        : null;

      return uploadBase64ToCloudinary(img.base64, 'partner-documents', publicId);
    });

    const results = await Promise.all(uploadPromises);

    const files = results.map(result => ({
      url: result.url,
      publicId: result.publicId
    }));

    console.log(`[Upload Docs Base64] Successfully uploaded ${files.length} documents`);

    res.json({ success: true, files });
  } catch (error) {
    console.error('Upload Docs Base64 Error:', error);
    res.status(500).json({ message: error.message || 'Upload failed' });
  }
};

export const lazyEnquiryLoginRegister = async (req, res) => {
  try {
    const { name, email, message, propertyId } = req.body;
    const phone = asStr(req.body.phone);
    const otp = asStr(req.body.otp);

    if (!phone || !otp || !name || !propertyId) {
      return res.status(400).json({ success: false, message: 'Name, Phone, OTP and Property ID are required' });
    }

    // Verify OTP from Otp db or user.otp
    const otpRecord = await Otp.findOne({ phone });
    let isOtpValid = !!otpRecord && otpMatches(otpRecord.otp, otp) && otpRecord.expiresAt >= Date.now();

    if (!isOtpValid) {
      const existingUser = await User.findOne({ phone }).select('+otp +otpExpires');
      if (existingUser && otpMatches(existingUser.otp, otp) && existingUser.otpExpires >= Date.now()) {
        isOtpValid = true;
        existingUser.otp = undefined;
        existingUser.otpExpires = undefined;
        await existingUser.save();
      }
    }

    if (!isOtpValid) {
      return res.status(400).json({ success: false, message: 'Invalid or expired OTP' });
    }
    if (otpRecord) {
      await Otp.deleteOne({ phone });
    }

    // Find if user exists
    let user = await User.findOne({ phone });
    let isNewUser = false;

    if (!user) {
      user = new User({
        name,
        phone,
        email: email || undefined,
        role: 'user',
        isVerified: true,
        password: await bcrypt.hash(Math.random().toString(36), 10)
      });
      isNewUser = true;
    } else {
      if (!user.name) user.name = name;
      if (email && !user.email) user.email = email;
      user.isVerified = true;
    }

    await user.save();

    // Create the enquiry
    const enquiryId = `ENQ-${Date.now()}-${Math.floor(Math.random() * 9000 + 1000)}`;
    const EnquiryModel = (await import('../models/Enquiry.js')).default;
    const PropertyModel = (await import('../models/Property.js')).default;

    const property = await PropertyModel.findById(propertyId);
    if (!property) {
      return res.status(404).json({ success: false, message: 'Property not found' });
    }

    const enquiry = new EnquiryModel({
      enquiryId,
      userId: user._id,
      propertyId,
      name: user.name || name,
      phone: user.phone || phone,
      email: user.email || email || 'guest@getrighthome.com',
      enquiryType: 'callback',
      message: message || 'Interested in this property.',
      status: 'new'
    });

    await enquiry.save();

    // Increment lead counts
    await PropertyModel.findByIdAndUpdate(propertyId, { $inc: { enquiryCount: 1 } });
    if (property.partnerId) {
      await Partner.findByIdAndUpdate(property.partnerId, {
        $inc: { 'subscription.leadsUsedThisMonth': 1 }
      });
    } else if (property.userId) {
      await User.findByIdAndUpdate(property.userId, {
        $inc: { 'subscription.leadsUsedThisMonth': 1 }
      });
    }

    const token = generateToken(user._id, user.role);
    setTokenCookie(res, token, req);
    res.status(200).json({
      success: true,
      message: isNewUser ? 'Account registered & Enquiry submitted' : 'Login successful & Enquiry submitted',
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        isPartner: user.isPartner || false,
        profileImage: user.profileImage
      },
      enquiry
    });

  } catch (error) {
    console.error('Lazy Enquiry Error:', error);
    res.status(500).json({ success: false, message: 'Server error during enquiry submission' });
  }
};

export const lazyListingLoginRegister = async (req, res) => {
  try {
    const { name, role } = req.body;
    const phone = asStr(req.body.phone);
    const otp = asStr(req.body.otp);

    if (!phone || !otp || !role) {
      return res.status(400).json({ success: false, message: 'Phone, OTP and Role are required' });
    }

    if (!['owner', 'broker', 'builder'].includes(role)) {
      return res.status(400).json({ success: false, message: 'Invalid role' });
    }

    // Verify OTP from Otp db or user.otp
    const otpRecord = await Otp.findOne({ phone });
    let isOtpValid = !!otpRecord && otpMatches(otpRecord.otp, otp) && otpRecord.expiresAt >= Date.now();

    if (!isOtpValid) {
      const existingUser = await User.findOne({ phone }).select('+otp +otpExpires');
      if (existingUser && otpMatches(existingUser.otp, otp) && existingUser.otpExpires >= Date.now()) {
        isOtpValid = true;
        existingUser.otp = undefined;
        existingUser.otpExpires = undefined;
        await existingUser.save();
      }
    }

    if (!isOtpValid) {
      return res.status(400).json({ success: false, message: 'Invalid or expired OTP' });
    }
    if (otpRecord) {
      await Otp.deleteOne({ phone });
    }

    let user = await User.findOne({ phone });
    let isUpgrade = false;
    let isNewUser = false;

    if (!user) {
      if (!name) {
        return res.status(400).json({ success: false, message: 'Name is required for registration' });
      }
      user = new User({
        name,
        phone,
        role,
        isVerified: true,
        password: await bcrypt.hash(Math.random().toString(36), 10)
      });
      isNewUser = true;
    } else {
      if (user.role === 'user') {
        user.role = role;
        isUpgrade = true;
      }
      if (name && !user.name) user.name = name;
      user.isVerified = true;
    }

    await user.save();

    const token = generateToken(user._id, user.role);
    setTokenCookie(res, token, req);
    res.status(200).json({
      success: true,
      message: isNewUser 
        ? 'Account registered successfully' 
        : (isUpgrade ? 'Account upgraded successfully' : 'Login successful'),
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        isPartner: user.isPartner || false,
        profileImage: user.profileImage
      }
    });

  } catch (error) {
    console.error('Lazy Listing Error:', error);
    res.status(500).json({ success: false, message: 'Server error during listing authentication' });
  }
};

/**
 * @desc    Logout User / Clear Cookie
 * @route   POST /api/auth/logout
 * @access  Public
 */
export const logout = async (req, res) => {
  try {
    const isLocal = req.headers.host?.includes('localhost') || 
                    req.headers.host?.includes('127.0.0.1') || 
                    req.headers.host?.includes('192.168.') || 
                    req.headers.host?.includes('10.') || 
                    req.headers.host?.includes('172.');
    const secure = process.env.NODE_ENV === 'production' && !isLocal;
    res.clearCookie('token', {
      httpOnly: true,
      secure: secure,
      sameSite: secure ? 'none' : 'lax'
    });
    res.status(200).json({ success: true, message: 'Logged out successfully' });
  } catch (error) {
    console.error('Logout Error:', error);
    res.status(500).json({ message: 'Server error during logout' });
  }
};

/**
 * @desc    Delete user/partner account
 * @route   DELETE /api/auth/delete-account
 * @access  Private
 */
export const deleteAccount = async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: 'User not authenticated' });
    }

    const role = req.user?.role;
    if (role === 'partner') {
      await Partner.findByIdAndDelete(userId);
    } else {
      await User.findByIdAndDelete(userId);
    }

    // Clear authentication cookie
    const isLocal = req.headers.host?.includes('localhost') || 
                    req.headers.host?.includes('127.0.0.1') || 
                    req.headers.host?.includes('192.168.') || 
                    req.headers.host?.includes('10.') || 
                    req.headers.host?.includes('172.');
    const secure = process.env.NODE_ENV === 'production' && !isLocal;
    res.clearCookie('token', {
      httpOnly: true,
      secure: secure,
      sameSite: secure ? 'none' : 'lax'
    });

    res.status(200).json({ success: true, message: 'Account deleted successfully' });
  } catch (error) {
    console.error('Delete Account Error:', error);
    res.status(500).json({ success: false, message: 'Server error deleting account' });
  }
};
