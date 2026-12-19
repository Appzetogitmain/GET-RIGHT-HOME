import React, { useState, useEffect, useLayoutEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiBriefcase, FiCheckCircle, FiClock, FiTrendingUp, FiChevronRight, FiUser, FiBell, FiMapPin, FiArrowRight, FiAlertCircle, FiAlertTriangle, FiTool, FiNavigation, FiX, FiCheck, FiStar, FiTarget, FiGift, FiAward, FiThumbsUp, FiLock, FiClipboard, FiHeadphones, FiBook, FiPhone, FiMail, FiXCircle, FiTag, FiSend } from 'react-icons/fi';
import { FaWallet, FaHourglassHalf } from 'react-icons/fa';
import { workerTheme as themeColors } from '../../../../theme';
import Header from '../../components/layout/Header';
import workerService from '../../../../services/workerService';
import { SkeletonProfileHeader, SkeletonDashboardStats, SkeletonList } from '../../../../components/common/SkeletonLoaders';
import OptimizedImage from '../../../../components/common/OptimizedImage';
import { useSocket } from '../../../../context/SocketContext';
import WorkerJobAlertModal from '../../components/bookings/WorkerJobAlertModal';
import WorkerOfflineModal from './components/WorkerOfflineModal';
import LogoLoader from '../../../../components/common/LogoLoader';
import workerWalletService from '../../../../services/workerWalletService';
import useFeatureFlags from '../../../../hooks/useFeatureFlags';

const ACHIEVEMENT_ICONS = {
  FiStar: FiStar,
  FiAward: FiAward,
  FiClock: FiClock,
  FiCheckCircle: FiCheckCircle,
  FiTrendingUp: FiTrendingUp,
  FiThumbsUp: FiThumbsUp
};

const readCachedWorkerProfile = () => {
  try {
    const cached = JSON.parse(localStorage.getItem('workerData') || 'null');
    if (!cached?.id && !cached?._id) return null;
    return {
      name: cached.name || 'Worker Name',
      phone: cached.phone || '',
      photo: cached.profilePhoto || null,
      categories: cached.serviceCategories || [],
      professions: (cached.professions || []).map((p) => typeof p === 'string' ? p : p.name).filter(Boolean),
      address: cached.address || null,
      approvalStatus: cached.approvalStatus || 'pending',
      status: cached.status || 'offline',
      // Cached identity is enough to paint immediately, but actions which need
      // fresh approval/status still wait for the profile request below.
      loaded: false
    };
  } catch {
    return null;
  }
};


const Dashboard = () => {
  const navigate = useNavigate();
  const flags = useFeatureFlags();

  // Helper function to convert hex to rgba
  const hexToRgba = (hex, alpha) => {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  };

  // Helper function to get status label
  const getStatusLabel = (status) => {
    const statusMap = {
      'PENDING': 'Pending',
      'ACCEPTED': 'Accepted',
      'REJECTED': 'Rejected',
      'COMPLETED': 'Completed',
      'ASSIGNED': 'Assigned',
      'VISITED': 'Visited',
      'WORK_DONE': 'Work Done',
    };
    return statusMap[status] || status;
  };

  const [stats, setStats] = useState({
    pendingJobs: 0,
    acceptedJobs: 0,
    completedJobs: 0,
    cancelledJobs: 0,
    totalEarnings: 0,
    thisMonthEarnings: 0,
    rating: 0,
    walletBalance: 0,
    targetTitle: 'Monthly Target',
    monthlyTarget: 30,
    monthlyTargetBonus: 5000,
    targetCompletedJobs: 0,
    targetStartDate: null,
    targetEndDate: null,
    workerAchievements: [],
    workerReferralBonusReferrer: 0,
    workerReferralCode: null,
  });
  const [workerProfile, setWorkerProfile] = useState(() => readCachedWorkerProfile() || ({
    name: 'Worker Name',
    phone: '',
    photo: null,
    categories: [],
    professions: [],
    address: null,
    approvalStatus: 'pending',
    status: 'offline',
    loaded: false
  }));
  const [subscriptionStatus, setSubscriptionStatus] = useState(null);
  const [emergencyJobs, setEmergencyJobs] = useState([]);
  const [recentJobs, setRecentJobs] = useState([]);
  const isBusy = workerProfile.status === 'busy';

  // Set background gradient
  useLayoutEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const root = document.getElementById('root');
    const bgStyle = themeColors.backgroundGradient;

    if (html) html.style.background = bgStyle;
    if (body) body.style.background = bgStyle;
    if (root) root.style.background = bgStyle;

    return () => {
      if (html) html.style.background = '';
      if (body) body.style.background = '';
      if (root) root.style.background = '';
    };
  }, []);


  // A successful login already gives us identity data. Use it for the first
  // paint instead of showing a full-page skeleton while the network warms up.
  const [loading, setLoading] = useState(() => !readCachedWorkerProfile());
  const [error, setError] = useState(null);
  const socket = useSocket();

  const [alertJobId, setAlertJobId] = useState(null);
  const [isOnline, setIsOnline] = useState(false);
  const [todayMarked, setTodayMarked] = useState(true);
  const [todayPending, setTodayPending] = useState(false);
  const [togglingOnline, setTogglingOnline] = useState(false);
  const [locationWatchId, setLocationWatchId] = useState(null);

  // Offline Leave Request states
  const [offlineModalOpen, setOfflineModalOpen] = useState(false);
  const [submittingOffline, setSubmittingOffline] = useState(false);
  const [pendingOfflineRequest, setPendingOfflineRequest] = useState(null);
  const [activeOfflineSchedule, setActiveOfflineSchedule] = useState(null);

  // Emergency SOS — silent alert to admin, never places a call
  const DEFAULT_EMERGENCY_MESSAGE = 'I need urgent help — please contact me immediately.';
  const [showEmergencyModal, setShowEmergencyModal] = useState(false);
  const [emergencyMessage, setEmergencyMessage] = useState(DEFAULT_EMERGENCY_MESSAGE);
  const [sendingEmergency, setSendingEmergency] = useState(false);

  const handleSendEmergencyAlert = async () => {
    if (!emergencyMessage.trim() || sendingEmergency) return;
    setSendingEmergency(true);
    const { toast } = await import('react-hot-toast');
    try {
      // Best-effort location — never block the alert on it, and never ask
      // twice if the worker already denied location elsewhere in the app.
      let location = null;
      try {
        location = await new Promise((resolve) => {
          if (!navigator.geolocation) return resolve(null);
          navigator.geolocation.getCurrentPosition(
            (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
            () => resolve(null),
            { timeout: 3000 }
          );
        });
      } catch {
        location = null;
      }

      const res = await workerService.sendEmergencyAlert(emergencyMessage.trim(), location);
      if (res.success) {
        toast.success('Alert sent to admin');
        setShowEmergencyModal(false);
        setEmergencyMessage(DEFAULT_EMERGENCY_MESSAGE);
      } else {
        toast.error(res.message || 'Failed to send alert');
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to send alert');
    } finally {
      setSendingEmergency(false);
    }
  };

  // Get current GPS position as a promise
  const getCurrentPosition = () => {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error('Geolocation not supported'));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        (err) => reject(err),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
      );
    });
  };

  // Toggle online/offline with GPS & Approval Check
  const handleToggleOnline = async () => {
    // If currently online, worker wants to toggle OFFLINE:
    if (isOnline) {
      // Worker marks which days they work and which they're on leave
      navigate('/worker/availability');
      return;
    }

    // Worker wants to toggle ONLINE: today must be marked Available first
    if (!todayMarked) {
      const { toast } = await import('react-hot-toast');
      toast.error(todayPending
        ? "Today's availability is waiting for admin approval."
        : "Not marked for today. Mark today as Available in 'My availability' to go online.");
      navigate('/worker/availability');
      return;
    }

    // Profile never loaded (e.g. server unreachable): don't claim "pending approval".
    if (!workerProfile.loaded) {
      const { toast } = await import('react-hot-toast');
      toast.error('Could not load your profile. Check your internet connection and refresh.');
      return;
    }

    // 1. Enforce verified/approved status check
    if (workerProfile.approvalStatus !== 'approved') {
      const { toast } = await import('react-hot-toast');
      toast.error('Account verification pending. You can only go online after admin approval.');
      return;
    }

    // 2. Check if currently inside active approved offline schedule
    if (activeOfflineSchedule?.isActive) {
      const now = new Date();
      if (
        activeOfflineSchedule.startDateTime &&
        activeOfflineSchedule.endDateTime &&
        now >= new Date(activeOfflineSchedule.startDateTime) &&
        now <= new Date(activeOfflineSchedule.endDateTime)
      ) {
        const { toast } = await import('react-hot-toast');
        toast.error(`You are on approved offline leave until ${activeOfflineSchedule.endSlot || 'the scheduled end time'}. Contact admin to go online early.`);
        return;
      }
    }

    setTogglingOnline(true);
    const goingOnline = true;

    try {
      let lat, lng;
      // Get GPS location before going online
      try {
        const pos = await getCurrentPosition();
        lat = pos.lat;
        lng = pos.lng;
      } catch (geoErr) {
        console.error('GPS error:', geoErr);
        const { toast } = await import('react-hot-toast');
        toast.error('Location permission required to go online. Please enable GPS.');
        setTogglingOnline(false);
        return;
      }

      const res = await workerService.toggleOnline(goingOnline, lat, lng);
      if (res.success) {
        setIsOnline(goingOnline);
        const { toast } = await import('react-hot-toast');
        toast.success(res.message);

        // Start periodic location updates when online
        startLocationTracking();
      }
    } catch (error) {
      console.error('Toggle online error:', error);
      const { toast } = await import('react-hot-toast');
      toast.error(error.response?.data?.message || 'Failed to update status');
      if (error.response?.data?.code === 'AVAILABILITY_NOT_MARKED') {
        setTodayMarked(false);
        navigate('/worker/availability');
      }
      if (error.response?.data?.code === 'AVAILABILITY_PENDING_APPROVAL') {
        setTodayMarked(false);
        setTodayPending(true);
      }
    } finally {
      setTogglingOnline(false);
    }
  };

  // Submit Offline Leave Request
  const handleSubmitOfflineRequest = async (requestData) => {
    setSubmittingOffline(true);
    try {
      const res = await workerService.requestOffline(requestData);
      if (res.success) {
        const { toast } = await import('react-hot-toast');
        toast.success(res.message || 'Offline request submitted. Awaiting admin approval.');
        setPendingOfflineRequest(res.data);
        setOfflineModalOpen(false);
      }
    } catch (err) {
      const { toast } = await import('react-hot-toast');
      toast.error(err.response?.data?.message || 'Failed to submit offline request');
    } finally {
      setSubmittingOffline(false);
    }
  };

  // Cancel Pending Offline Leave Request
  const handleCancelPendingOffline = async () => {
    if (!pendingOfflineRequest?._id) return;
    if (!window.confirm('Are you sure you want to cancel your pending offline request?')) return;

    try {
      const res = await workerService.cancelOfflineRequest(pendingOfflineRequest._id);
      if (res.success) {
        const { toast } = await import('react-hot-toast');
        toast.success('Offline request cancelled');
        setPendingOfflineRequest(null);
      }
    } catch (err) {
      const { toast } = await import('react-hot-toast');
      toast.error(err.response?.data?.message || 'Failed to cancel offline request');
    }
  };

  // Periodic location tracking (every 2 minutes when online)
  const startLocationTracking = () => {
    stopLocationTracking(); // clear any existing
    const id = setInterval(async () => {
      try {
        const pos = await getCurrentPosition();
        await workerService.updateLocation(pos.lat, pos.lng);
      } catch (err) {
        console.warn('Background location update failed:', err.message);
      }
    }, 2 * 60 * 1000); // Every 2 minutes
    setLocationWatchId(id);
  };

  const stopLocationTracking = () => {
    if (locationWatchId) {
      clearInterval(locationWatchId);
      setLocationWatchId(null);
    }
  };

  // Cleanup on unmount
  useEffect(() => {
    return () => stopLocationTracking();
  }, [locationWatchId]);

  // Fetch Dashboard Data Function
  const fetchDashboardData = async () => {
    try {
      setError(null);

      // Start everything together, but only make the first screen wait for the
      // profile. Stats, wallet, subscription and leave state progressively fill
      // in afterwards; one slow secondary endpoint must not hold the whole UI.
      const profileRequest = workerService.getProfile({ light: 1 });
      const secondaryRequests = Promise.all([
        workerService.getDashboardStats().catch((err) => { console.error('Dashboard stats failed:', err); return null; }),
        workerService.getSubscriptionStatus().catch((err) => { console.error('Subscription status failed:', err); return null; }),
        workerWalletService.getWallet().catch(() => null),
        workerService.getActiveOfflineRequest().catch(() => null)
      ]);
      const profileRes = await profileRequest;

      if (profileRes?.success && profileRes?.worker) {
        const profile = profileRes.worker;
        const zoneNames = profile.zoneNames || (profile.zones?.length > 0 ? profile.zones : (profile.address?.city ? [profile.address.city] : []));
        const primaryZone = profile.primaryZone || zoneNames[0] || profile.address?.city || 'Zone Not Assigned';

        setWorkerProfile({
          name: profile.name || 'Worker Name',
          phone: profile.phone || '',
          photo: profile.profilePhoto || null,
          categories: profile.serviceCategories || (profile.serviceCategory ? [profile.serviceCategory] : []),
          professions: (profile.professions || []).map((p) => p.name),
          address: profile.address,
          approvalStatus: profile.approvalStatus || 'pending',
          loaded: true,
          status: profile.status || (profile.isOnline ? 'online' : 'offline'),
          zoneNames,
          primaryZone
        });
        // Sync online status from DB
        setIsOnline(profile.isOnline || false);
        setTodayMarked(profile.todayAvailabilityMarked !== false);
        setTodayPending(!!profile.todayAvailabilityPending);
        localStorage.setItem('workerIsBusy', profile.status === 'busy' ? 'true' : 'false');
        try {
          const cached = JSON.parse(localStorage.getItem('workerData') || '{}');
          localStorage.setItem('workerData', JSON.stringify({
            ...cached,
            id: profile.id || profile._id || cached.id,
            name: profile.name,
            phone: profile.phone,
            profilePhoto: profile.profilePhoto,
            serviceCategories: profile.serviceCategories,
            professions: profile.professions,
            address: profile.address,
            approvalStatus: profile.approvalStatus,
            offlineVerificationStatus: profile.offlineVerificationStatus || null,
            status: profile.status
          }));
        } catch {
          // Storage can be unavailable in restricted webviews; live state still works.
        }
        if (
          (profile.approvalStatus && profile.approvalStatus !== 'approved') ||
          profile.offlineVerificationStatus === 'pending'
        ) {
          navigate('/worker/verification-pending', { replace: true });
          return;
        }
      }

      // The dashboard now has enough data for a useful first paint.
      setLoading(false);

      const [statsRes, subRes, walletRes, offlineRes] = await secondaryRequests;

      // Sync offline request and active leave schedule
      if (offlineRes?.success) {
        setPendingOfflineRequest(offlineRes.pendingRequest || null);
        setActiveOfflineSchedule(offlineRes.activeSchedule || null);
        if (offlineRes.isOnline !== undefined) {
          setIsOnline(offlineRes.isOnline);
        }
        if (offlineRes.todayAvailabilityMarked !== undefined) setTodayMarked(offlineRes.todayAvailabilityMarked);
        if (offlineRes.todayAvailabilityPending !== undefined) setTodayPending(offlineRes.todayAvailabilityPending);
      }

      if (statsRes?.success) {
        const { totalEarnings, todayEarnings, thisWeekEarnings, thisMonthEarnings, activeJobs, pendingJobs, acceptedJobs, completedJobs, targetCompletedJobs, cancelledJobs, monthlyTarget, monthlyTargetBonus, targetStartDate, targetEndDate, workerAchievements, rating, recentJobs: apiRecentJobs, emergencyJobs: apiEmergencyJobs, workerReferralBonusReferrer, workerReferralCode } = statsRes.data;
        setStats(prev => ({
          ...prev,
          totalEarnings: totalEarnings || 0,
          todayEarnings: todayEarnings || 0,
          thisWeekEarnings: thisWeekEarnings || 0,
          thisMonthEarnings: thisMonthEarnings || 0,
          helperJobs: statsRes.data.helperJobs || 0,
          pendingJobs: pendingJobs !== undefined ? pendingJobs : (activeJobs || 0),
          acceptedJobs: acceptedJobs !== undefined ? acceptedJobs : (activeJobs || 0),
          completedJobs: completedJobs || 0,
          cancelledJobs: cancelledJobs || 0,
          targetCompletedJobs: targetCompletedJobs || 0,
          targetTitle: statsRes.data.targetTitle || 'Monthly Target',
          monthlyTarget: monthlyTarget || 30,
          monthlyTargetBonus: monthlyTargetBonus || 5000,
          targetStartDate: targetStartDate || null,
          targetEndDate: targetEndDate || null,
          workerAchievements: workerAchievements || [],
          workerReferralBonusReferrer: workerReferralBonusReferrer || 0,
          workerReferralCode: workerReferralCode || null,
          rating: rating || 0,
          walletBalance: walletRes?.success ? (walletRes.data?.balance || 0) : prev.walletBalance
        }));

        if (apiRecentJobs && apiRecentJobs.length > 0) {
          setRecentJobs(apiRecentJobs.map(job => ({
            id: job._id,
            serviceType: job.serviceId?.title || job.serviceName || 'Service',
            customerName: job.userId?.name || 'Customer',
            location: job.address?.city || 'Location N/A',
            time: job.scheduledTime || 'N/A',
            status: job.status,
            price: job.finalAmount,
          })));
        }

        if (apiEmergencyJobs) {
          setEmergencyJobs(apiEmergencyJobs);
        }
      }

      if (subRes && subRes.success) {
        setSubscriptionStatus(subRes.data);
      }

    } catch (err) {
      console.error('Dashboard fetch error:', err);
      setError('Failed to load dashboard data');
      setLoading(false);
    }
  };

  useEffect(() => {
    const handleCapacityChanged = (event) => {
      const next = event.detail?.status;
      if (next) setWorkerProfile((prev) => ({ ...prev, status: next }));
    };
    window.addEventListener('workerCapacityChanged', handleCapacityChanged);
    return () => window.removeEventListener('workerCapacityChanged', handleCapacityChanged);
  }, []);

  const handleEmergencyResponse = async (jobId, status) => {
    try {
      const res = await workerService.respondToJob(jobId, status);
      if (res.success) {
        const { toast } = await import('react-hot-toast');

        // Match popup logic: Clear from local storage so it doesn't reappear
        const pendingJobs = JSON.parse(localStorage.getItem('workerPendingJobs') || '[]');
        const updated = pendingJobs.filter(b => String(b.id || b._id) !== String(jobId));
        localStorage.setItem('workerPendingJobs', JSON.stringify(updated));

        // Remove from active alerts if any
        window.dispatchEvent(new CustomEvent('removeWorkerJobAlert', { detail: { id: jobId } }));

        if (status === 'ACCEPTED') {
          toast.success('Job Accepted Successfully!');
          // Dashboard will unmount, but let's dispatch just in case
          window.dispatchEvent(new Event('workerJobsUpdated'));
          navigate(`/worker/job/${jobId}`);
        } else {
          toast.success('Job Declined');
          fetchDashboardData();
        }
      } else {
        const { toast } = await import('react-hot-toast');
        toast.error(res.message || 'Failed to update job status');
      }
    } catch (error) {
      const { toast } = await import('react-hot-toast');
      toast.error('Failed to update job status');
    }
  };

  // Load real data from API
  useEffect(() => {
    fetchDashboardData();

    // Listen for updates
    const handleUpdate = () => {
      fetchDashboardData();
    };
    window.addEventListener('workerJobsUpdated', handleUpdate);
    window.addEventListener('workerOfflineStatusUpdated', handleUpdate);

    return () => {
      window.removeEventListener('workerJobsUpdated', handleUpdate);
      window.removeEventListener('workerOfflineStatusUpdated', handleUpdate);
    };

  }, []);

  // Compute Highest Earned Achievement for the Badge
  let highestAchievement = null;
  if (stats.workerAchievements && stats.workerAchievements.length > 0) {
    const earned = stats.workerAchievements.filter(a => stats.completedJobs >= a.jobThreshold);
    if (earned.length > 0) {
      highestAchievement = [...earned].sort((a, b) => a.jobThreshold - b.jobThreshold).pop();
    }
  }

  const getTierColor = (tier) => {
    switch (tier?.toLowerCase()) {
      case 'bronze': return 'bg-[#CD7F32] text-white';
      case 'silver': return 'bg-[#C0C0C0] text-gray-800';
      case 'gold': return 'bg-[#F5B01B] text-white';
      case 'platinum': return 'bg-[#E5E4E2] text-gray-800';
      case 'diamond': return 'bg-[#b9f2ff] text-blue-800';
      default: return 'bg-[#F5B01B] text-white';
    }
  };

  // Clean up previous unnecessary local socket listeners since SocketContext handles global job alerts
  useEffect(() => {
    // Only keeping push notification handling if needed locally, but we don't need to open any local modal
    const handlePushNotification = (e) => {
      // Just refresh data on push
      fetchDashboardData();
    };

    window.addEventListener('appNotificationReceived', handlePushNotification);

    return () => {
      window.removeEventListener('appNotificationReceived', handlePushNotification);
    };
  }, []);


  if (loading) {
    return (
      <div className="min-h-screen pb-20" style={{ background: themeColors.backgroundGradient }}>
        <Header title="Dashboard" showBack={false} />
        <main className="px-4 py-4 space-y-6">
          <SkeletonProfileHeader />
          <SkeletonDashboardStats />
          <div className="space-y-4">
            <div className="h-6 w-32 bg-slate-200 rounded animate-pulse"></div>
            <SkeletonList count={3} />
          </div>
        </main>
      </div>
    );
  }

  const zoneLabel = workerProfile.zoneNames?.join(', ') || workerProfile.primaryZone || workerProfile.address?.city || '';
  const statusTone = isBusy ? 'amber' : isOnline ? 'emerald' : 'slate';

  return (
    <div className="min-h-screen pb-20" style={{ background: themeColors.backgroundGradient }}>
      <main className="pt-0">
        {/* Profile & Status Section */}
        <div className="relative bg-gradient-to-br from-[#2563EB] via-[#3B82F6] to-[#60A5FA] px-5 pt-5 pb-10 rounded-b-[2rem] shadow-[0_12px_30px_-10px_rgba(37,99,235,0.55)] overflow-hidden">
          {/* Decorative shapes */}
          <div className="absolute -top-16 -right-12 w-56 h-56 rounded-full bg-white/10 blur-2xl pointer-events-none" />
          <div className="absolute -bottom-20 -left-10 w-48 h-48 rounded-full bg-white/10 blur-2xl pointer-events-none" />
          {/* Profile Info */}
          <div className="flex items-start gap-4 relative z-10">
            <div className="relative shrink-0">
              {/* Profile Photo */}
              <div className="w-[72px] h-[72px] rounded-full border-2 border-white overflow-hidden bg-white/20 flex items-center justify-center shadow-sm">
                {workerProfile.photo ? (
                  <OptimizedImage
                    src={workerProfile.photo}
                    alt={workerProfile.name}
                    className="w-full h-full object-cover"
                    width={72}
                    height={72}
                  />
                ) : (
                  <FiUser className="w-8 h-8 text-white" />
                )}
              </div>
              {/* Verified Badge */}
              <div className="absolute bottom-0 right-0 bg-white rounded-full p-[2px] shadow-sm">
                <div className="bg-[#3B82F6] text-white rounded-full w-4 h-4 flex items-center justify-center">
                  <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeWidth="3">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                </div>
              </div>
            </div>

            <div className="flex-1 min-w-0 pt-1">
              <p className="text-white/90 text-sm font-medium mb-0.5">Good Afternoon,</p>
              <h2 className="text-white text-[22px] font-bold flex items-center gap-1.5 mb-2 leading-tight">
                {workerProfile.name} <span className="text-xl">👋</span>
              </h2>
              <div className="flex items-center gap-2 mb-2 flex-wrap">
                {highestAchievement && (
                  <div className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold shadow-sm ${getTierColor(highestAchievement.tier)}`}>
                    <span className="text-[10px]">🛡️</span> {highestAchievement.tier} Partner
                  </div>
                )}
                {zoneLabel && (
                  <div className="flex items-center gap-1 text-white text-xs font-semibold bg-white/15 px-2.5 py-0.5 rounded-full backdrop-blur-sm border border-white/25 max-w-full">
                    <FiMapPin className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span className="capitalize truncate">{zoneLabel}</span>
                  </div>
                )}
              </div>
              {workerProfile.professions && workerProfile.professions.length > 0 && (
                <p className="text-white text-[13px] font-medium truncate opacity-95 tracking-wide">
                  {workerProfile.professions.join(' • ')}
                </p>
              )}
            </div>
          </div>

        </div>

        {/* Status Card (overlaps header, stays in normal flow so it never covers content) */}
        <div className="relative z-20 px-4 -mt-5 mb-2">
          <div className="bg-white rounded-3xl p-4 shadow-[0_10px_30px_-8px_rgba(15,23,42,0.18)] border border-slate-100">
            <div className="flex items-center gap-3">
              <div className={`relative w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${statusTone === 'amber' ? 'bg-amber-50' : statusTone === 'emerald' ? 'bg-emerald-50' : 'bg-slate-100'}`}>
                {isOnline && !isBusy && <span className="absolute inset-0 rounded-2xl bg-emerald-400/20 animate-ping" />}
                <span className={`relative w-3 h-3 rounded-full ${statusTone === 'amber' ? 'bg-amber-500' : statusTone === 'emerald' ? 'bg-emerald-500' : 'bg-slate-400'}`} />
              </div>

              <div className="flex-1 min-w-0">
                <h3 className="text-[#1E3A8A] font-bold text-base leading-tight tracking-tight">
                  {isBusy ? 'You are Busy' : isOnline ? 'You are Online' : !todayMarked ? (todayPending ? 'Awaiting admin approval' : 'Not marked for today') : 'You are Offline'}
                </h3>
                <p className="text-slate-500 text-xs font-medium mt-0.5 leading-snug">
                  {isBusy ? 'Complete your current work to receive the next booking' : isOnline ? 'Receiving nearby job requests' : !todayMarked ? (todayPending ? "Availability pending approval. You can go online once approved." : "Mark today as Available to go online.") : 'Go online to receive jobs'}
                </p>
              </div>

              {/* Toggle Switch */}
              <button
                type="button"
                onClick={handleToggleOnline}
                disabled={togglingOnline || isBusy}
                title={isBusy ? 'Finish the current job before changing availability' : isOnline ? 'Click to go Offline' : 'Click to go Online'}
                className={`relative inline-flex h-8 w-[56px] shrink-0 items-center rounded-full p-1 transition-colors duration-300 ease-in-out shadow-inner cursor-pointer ${
                  isBusy ? 'bg-amber-400 cursor-not-allowed' : isOnline ? 'bg-emerald-500' : 'bg-slate-300 hover:bg-slate-400/80'
                }`}
              >
                <span
                  className={`flex h-6 w-6 transform items-center justify-center rounded-full bg-white shadow-md transition-transform duration-300 ease-in-out ${
                    isOnline ? 'translate-x-6' : 'translate-x-0'
                  }`}
                >
                  {togglingOnline ? (
                    <div className={`w-3 h-3 border-[2px] border-current border-t-transparent rounded-full animate-spin ${isOnline ? 'text-emerald-500' : 'text-slate-400'}`} />
                  ) : (
                    <span className={`w-2 h-2 rounded-full ${isOnline ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                  )}
                </span>
              </button>
            </div>

            {/* Meta row */}
            <div className="mt-3 pt-3 border-t border-slate-100 flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-50 text-slate-600 text-[11px] font-semibold">
                <FiMapPin className={`w-3 h-3 ${isOnline ? 'text-emerald-500' : 'text-slate-400'}`} />
                {isOnline ? 'GPS Active' : 'GPS Idle'}
              </span>
              {zoneLabel && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 text-blue-600 text-[11px] font-semibold capitalize">
                  {zoneLabel} Zone
                </span>
              )}
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-50 text-slate-500 text-[11px] font-semibold">
                <FiClock className="w-3 h-3" />
                Just now
              </span>
              <button
                type="button"
                onClick={() => navigate('/worker/availability')}
                className="ml-auto inline-flex items-center gap-0.5 text-[#2563EB] text-xs font-bold active:scale-95 transition-transform"
              >
                My availability <FiChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Pending Offline Request Banner */}
        {pendingOfflineRequest && (
          <div className="px-5 mt-3 -mb-2">
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-xl bg-amber-100 flex items-center justify-center text-amber-700 shrink-0 mt-0.5">
                    <FiClock className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="font-bold text-amber-900 text-xs">Offline Request Pending Approval</h4>
                      <span className="px-1.5 py-0.5 bg-amber-200/70 text-amber-800 text-[10px] font-bold rounded">
                        Awaiting Admin
                      </span>
                    </div>
                    <p className="text-xs text-amber-800 mt-1 font-medium">
                      Date: <strong>{pendingOfflineRequest.dateStr}</strong> • Slots: <strong>{pendingOfflineRequest.startSlot?.display} - {pendingOfflineRequest.endSlot?.display}</strong>
                    </p>
                    <p className="text-[11px] text-amber-600 mt-0.5">
                      You will remain Online until Admin reviews your request.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCancelPendingOffline}
                  className="px-2.5 py-1 bg-white hover:bg-amber-100 text-amber-800 border border-amber-300 rounded-lg text-xs font-bold shadow-xs transition-colors shrink-0"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Active Approved Offline Leave Banner */}
        {!pendingOfflineRequest && activeOfflineSchedule?.isActive && (
          <div className="px-5 mt-3 -mb-2">
            <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 shadow-sm">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-xl bg-blue-100 flex items-center justify-center text-blue-700 shrink-0 mt-0.5">
                  <FiClock className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="font-bold text-blue-900 text-xs">Scheduled Offline Leave</h4>
                    <span className="px-1.5 py-0.5 bg-blue-200/70 text-blue-800 text-[10px] font-bold rounded">
                      Approved
                    </span>
                  </div>
                  <p className="text-xs text-blue-800 mt-1 font-medium">
                    Date: <strong>{activeOfflineSchedule.dateStr}</strong> • Slots: <strong>{activeOfflineSchedule.startSlot} - {activeOfflineSchedule.endSlot}</strong>
                  </p>
                  <p className="text-[11px] text-blue-600 mt-0.5">
                    Your status will automatically stay Offline during this approved window.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Incomplete Profile Prompt */}
        {workerProfile.loaded && ((!(workerProfile.professions?.length > 0) && !(workerProfile.categories?.length > 0)) ||
          !(workerProfile.address?.addressLine1 || workerProfile.address?.city)) && (
            <div className="px-4 pt-2 -mb-2">
              <div
                onClick={() => navigate('/worker/profile')}
                className="bg-blue-50 border-l-4 border-blue-500 p-4 rounded-r shadow-sm cursor-pointer hover:bg-blue-100 transition-colors"
              >
                <div className="flex items-center">
                  <div className="flex-shrink-0">
                    <FiClock className="h-5 w-5 text-blue-500" />
                  </div>
                  <div className="ml-3">
                    <p className="text-sm font-bold text-blue-700">Profile Incomplete</p>
                    <p className="text-sm text-blue-600">
                      Complete your profile (Address and Profession) to start receiving jobs.
                    </p>
                  </div>
                  <div className="ml-auto">
                    <FiArrowRight className="h-4 w-4 text-blue-500" />
                  </div>
                </div>
              </div>
            </div>
          )}

        {/* Emergency SOS */}
        <div className="px-4 pt-2 pb-2">
          <button
            onClick={() => setShowEmergencyModal(true)}
            className="w-full relative overflow-hidden rounded-2xl px-4 py-3 flex items-center gap-3 active:scale-[0.98] transition-all"
            style={{
              background: 'linear-gradient(135deg, #F87171 0%, #DC2626 60%, #B91C1C 100%)',
              boxShadow: '0 8px 20px -6px rgba(220, 38, 38, 0.45)',
            }}
          >
            {/* Ambient glow */}
            <div className="absolute top-0 right-0 w-28 h-28 bg-white/10 rounded-full -translate-y-12 translate-x-12 blur-2xl pointer-events-none"></div>

            {/* Pulsing icon badge */}
            <div className="relative w-11 h-11 rounded-full bg-white/15 backdrop-blur-sm flex items-center justify-center shrink-0 border border-white/25">
              <span className="absolute inset-0 rounded-full bg-white/40 animate-ping"></span>
              <FiAlertTriangle className="w-5 h-5 text-white relative z-10" />
            </div>

            <div className="text-left flex-1 relative z-10 min-w-0">
              <div className="flex items-center gap-1.5">
                <p className="text-sm font-black text-white tracking-tight">Emergency SOS</p>
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse"></span>
              </div>
              <p className="text-[11px] text-red-100 font-medium truncate">Silently alert admin if you need help</p>
            </div>

            <div className="w-8 h-8 rounded-full bg-white/15 flex items-center justify-center shrink-0 relative z-10">
              <FiChevronRight className="w-4 h-4 text-white" />
            </div>
          </button>
        </div>

        {/* Added by admin as a helper on someone's job */}
        {stats.helperJobs > 0 && (
          <div className="px-4 pt-4">
            <button
              type="button"
              onClick={() => navigate('/worker/jobs')}
              className="flex w-full items-center justify-between rounded-2xl border border-violet-100 bg-violet-50 px-4 py-3.5 text-left shadow-sm"
            >
              <div>
                <p className="text-sm font-bold text-violet-900">You've been added as a helper</p>
                <p className="text-xs text-violet-700">
                  {stats.helperJobs} job{stats.helperJobs > 1 ? 's' : ''} to help on — open My Jobs for the address and time
                </p>
              </div>
              <FiChevronRight className="h-5 w-5 shrink-0 text-violet-500" />
            </button>
          </div>
        )}

        {/* Earnings Card */}
        <div className="px-4 pt-4">
          <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_20px_rgba(0,0,0,0.06)] border border-gray-50 mb-6">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-[#1E3A8A] text-lg font-bold">Earnings</h2>
              {flags.workerRazorpay !== false && (
                <button
                  onClick={() => navigate('/worker/wallet')}
                  className="text-[#3B82F6] text-sm font-bold flex items-center gap-0.5 active:scale-95 transition-transform"
                >
                  History <FiChevronRight className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between mb-6">
              <div className="text-center flex-1">
                <p className="text-[#8492A6] text-xs font-semibold mb-1">Today</p>
                <p className="text-[#1E3A8A] text-[17px] font-bold">₹{stats.todayEarnings !== undefined ? stats.todayEarnings.toLocaleString() : '0'}</p>
              </div>
              <div className="w-[1px] h-10 bg-gray-100"></div>
              <div className="text-center flex-1">
                <p className="text-[#8492A6] text-xs font-semibold mb-1">This Week</p>
                <p className="text-[#1E3A8A] text-[17px] font-bold">₹{stats.thisWeekEarnings !== undefined ? stats.thisWeekEarnings.toLocaleString() : '0'}</p>
              </div>
              <div className="w-[1px] h-10 bg-gray-100"></div>
              <div className="text-center flex-1">
                <p className="text-[#8492A6] text-xs font-semibold mb-1">This Month</p>
                <p className="text-[#1E3A8A] text-[17px] font-bold">₹{stats.thisMonthEarnings !== undefined ? stats.thisMonthEarnings.toLocaleString() : '0'}</p>
              </div>
            </div>

            {flags.workerRazorpay !== false && (
              <div className="bg-[#EFF6FF] rounded-[16px] p-4 flex items-center justify-between border border-[#DBEAFE]">
                <div>
                  <p className="text-[#2563EB] text-xs font-bold mb-1">Wallet Balance</p>
                  <p className="text-[#2563EB] text-[22px] font-extrabold tracking-tight leading-none">₹{stats.walletBalance.toLocaleString()}</p>
                </div>
                <button
                  onClick={() => navigate('/worker/wallet')}
                  className="bg-[#3B82F6] text-white px-5 py-2.5 rounded-full text-[13px] font-bold flex items-center gap-1.5 shadow-[0_4px_12px_rgba(59,130,246,0.25)] active:scale-95 transition-transform"
                >
                  <div className="flex items-center gap-0.5">
                    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M12 2L1 7v2h22V7L12 2zm-9 9h3v7H3v-7zm7 0h3v7h-3v-7zm7 0h3v7h-3v-7zM1 20v2h22v-2H1z" />
                    </svg>
                    <FiArrowRight className="w-3 h-3 -ml-0.5 stroke-[3]" />
                  </div>
                  Withdraw
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Emergency Jobs Section */}
        {emergencyJobs.length > 0 && (
          <div className="px-4 pt-2 pb-2">
            <div className="flex items-center gap-1.5 mb-3 text-red-500 font-bold">
              <FiAlertCircle className="fill-current w-5 h-5" />
              <h2 className="text-lg">Emergency Jobs</h2>
            </div>
            <div className="space-y-4">
              {emergencyJobs.map((job) => (
                <div key={job._id} className="bg-white rounded-[20px] p-4 shadow-[0_4px_20px_rgba(239,68,68,0.15)] border border-red-400 relative">
                  <div className="inline-flex items-center gap-1.5 bg-[#FF4B4B] text-white px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider mb-3 absolute -top-3 left-4 border-2 border-white">
                    <FiAlertCircle className="w-3 h-3 stroke-[3]" />
                    Priority • Extra Earning
                  </div>

                  <div className="flex justify-between items-start mt-2">
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 rounded-full overflow-hidden bg-gray-100 flex-shrink-0">
                        {job.userId?.profilePicture ? (
                          <OptimizedImage src={job.userId.profilePicture} alt={job.userId.name} className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-gray-400"><FiUser className="w-6 h-6" /></div>
                        )}
                      </div>
                      <div>
                        <h3 className="text-[#2C3E50] font-bold text-[15px] leading-tight">{job.userId?.name || 'Customer'}</h3>
                        <div className="flex items-center text-[11px] text-gray-500 mt-0.5">
                          <FiStar className="text-blue-400 fill-blue-400 w-3 h-3 mr-1" />
                          <span className="font-semibold text-gray-700 mr-1">5.0</span>
                          <span>• {job.address?.city || 'Location N/A'}</span>
                        </div>
                      </div>
                    </div>
                    <div className="text-[#2563EB] font-extrabold text-lg">
                      ₹{job.finalAmount?.toLocaleString()}
                    </div>
                  </div>

                  <div className="inline-flex items-center gap-1.5 bg-[#EFF6FF] text-[#2563EB] px-2.5 py-1 rounded-lg text-xs font-bold mt-3">
                    <FiTool className="w-3.5 h-3.5" />
                    Emergency {job.serviceId?.title || job.serviceName || 'Service'}
                  </div>

                  <div className="flex items-center gap-4 text-gray-500 text-xs font-semibold mt-3 mb-4">
                    <div className="flex items-center gap-1">
                      <FiMapPin className="w-3.5 h-3.5" /> 1.2 km
                    </div>
                    <div className="flex items-center gap-1">
                      <FiClock className="w-3.5 h-3.5" />
                      {job.scheduledDate ? new Date(job.scheduledDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ', ' : ''}
                      {job.scheduledTime || 'ASAP'}
                    </div>
                    <div className="flex items-center gap-1">
                      <FaHourglassHalf className="w-3 h-3 text-gray-400" /> 60 min
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleEmergencyResponse(job._id, 'REJECTED')}
                      className="flex-1 py-2.5 rounded-xl border border-red-500 text-red-500 font-bold text-[13px] active:scale-95 transition-transform"
                    >
                      Decline
                    </button>
                    <button
                      onClick={() => window.open(`https://maps.google.com/?q=${job.address?.lat},${job.address?.lng}`)}
                      className="w-11 h-[42px] rounded-xl border border-gray-200 text-[#2C3E50] flex items-center justify-center active:scale-95 transition-transform shrink-0"
                    >
                      <FiNavigation className="w-4 h-4 fill-current" />
                    </button>
                    <button
                      onClick={() => handleEmergencyResponse(job._id, 'ACCEPTED')}
                      className="flex-[1.5] py-2.5 rounded-xl bg-[#10B981] text-white font-bold text-[13px] flex items-center justify-center gap-1.5 shadow-[0_4px_12px_rgba(16,185,129,0.3)] active:scale-95 transition-transform"
                    >
                      <FiCheck className="w-4 h-4 stroke-[3]" /> Accept
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Performance Dashboard Section */}
        <div className="px-4 pt-4 pb-2">
          <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_20px_rgba(0,0,0,0.06)] border border-gray-50 mb-2">
            <h2 className="text-[#1E3A8A] text-lg font-bold mb-4">Performance Dashboard</h2>
            <div className="grid grid-cols-3 gap-3">
              {/* Pending */}
              <div className="bg-[#F8FAFC] rounded-[16px] p-3 border border-gray-100 flex flex-col items-start">
                <div className="w-8 h-8 rounded-full bg-blue-50 flex items-center justify-center mb-2">
                  <FiClock className="text-blue-400 w-4 h-4" />
                </div>
                <p className="text-[#1E3A8A] text-[18px] font-bold leading-tight">{stats.pendingJobs || 0}</p>
                <p className="text-gray-500 text-[11px] font-medium mt-0.5">Pending</p>
              </div>
              {/* Accepted */}
              <div className="bg-[#F8FAFC] rounded-[16px] p-3 border border-gray-100 flex flex-col items-start">
                <div className="w-8 h-8 rounded-full bg-indigo-50 flex items-center justify-center mb-2">
                  <FiCheckCircle className="text-indigo-600 w-4 h-4" />
                </div>
                <p className="text-[#1E3A8A] text-[18px] font-bold leading-tight">{stats.acceptedJobs || 0}</p>
                <p className="text-gray-500 text-[11px] font-medium mt-0.5">Accepted</p>
              </div>
              {/* Completed */}
              <div className="bg-[#F8FAFC] rounded-[16px] p-3 border border-gray-100 flex flex-col items-start">
                <div className="w-8 h-8 rounded-full bg-emerald-50 flex items-center justify-center mb-2">
                  <div className="bg-emerald-500 rounded-full w-4 h-4 flex items-center justify-center">
                    <FiCheck className="text-white w-3 h-3 stroke-[3]" />
                  </div>
                </div>
                <p className="text-[#1E3A8A] text-[18px] font-bold leading-tight">{stats.completedJobs || 0}</p>
                <p className="text-gray-500 text-[11px] font-medium mt-0.5">Completed</p>
              </div>
              {/* Cancelled */}
              <div className="bg-[#F8FAFC] rounded-[16px] p-3 border border-gray-100 flex flex-col items-start">
                <div className="w-8 h-8 rounded-full bg-red-50 flex items-center justify-center mb-2">
                  <div className="border-[1.5px] border-red-400 rounded-full w-4 h-4 flex items-center justify-center">
                    <FiX className="text-red-400 w-3 h-3 stroke-[3]" />
                  </div>
                </div>
                <p className="text-[#1E3A8A] text-[18px] font-bold leading-tight">{stats.cancelledJobs || 0}</p>
                <p className="text-gray-500 text-[11px] font-medium mt-0.5">Cancelled</p>
              </div>
              {/* Rating */}
              <div className="bg-[#F8FAFC] rounded-[16px] p-3 border border-gray-100 flex flex-col items-start">
                <div className="w-8 h-8 rounded-full bg-blue-50 flex items-center justify-center mb-2">
                  <FiStar className="text-blue-400 fill-blue-400 w-4 h-4" />
                </div>
                <p className="text-[#1E3A8A] text-[18px] font-bold leading-tight">{stats.rating ? stats.rating.toFixed(1) : '0.0'}</p>
                <p className="text-gray-500 text-[11px] font-medium mt-0.5">Rating</p>
              </div>
              {/* Completion */}
              <div className="bg-[#F8FAFC] rounded-[16px] p-3 border border-gray-100 flex flex-col items-start">
                <div className="w-8 h-8 rounded-full bg-blue-50 flex items-center justify-center mb-2">
                  <div className="w-4 h-4 rounded-full border-2 border-blue-400 border-t-transparent border-l-transparent transform rotate-45" />
                </div>
                <p className="text-[#1E3A8A] text-[18px] font-bold leading-tight">
                  {stats.completedJobs + (stats.cancelledJobs || 0) > 0
                    ? Math.round((stats.completedJobs / (stats.completedJobs + (stats.cancelledJobs || 0))) * 100)
                    : 100}%
                </p>
                <p className="text-gray-500 text-[11px] font-medium mt-0.5">Completion</p>
              </div>
            </div>
          </div>
        </div>

        {/* Monthly Target Section */}
        <div className="px-4 pt-2 pb-2">
          <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_20px_rgba(0,0,0,0.06)] border border-gray-50 mb-2 relative overflow-hidden">
            <div className="absolute top-0 right-0 p-4 opacity-10 pointer-events-none">
              <FiTarget className="w-32 h-32 text-[#2563EB] transform translate-x-4 -translate-y-4 animate-[spin_15s_linear_infinite]" />
            </div>

            <div className="relative z-10">
              <div className="flex justify-between items-start mb-5">
                <div>
                  <h2 className="text-[#1E3A8A] text-lg font-bold">{stats.targetTitle}</h2>
                  <p className="text-gray-500 text-[13px] font-medium mt-0.5">Complete {stats.monthlyTarget} jobs to earn bonus</p>
                  {stats.targetStartDate && stats.targetEndDate && (
                    <p className="text-[10px] text-gray-400 font-bold mt-1">
                      Valid: {new Date(stats.targetStartDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} - {new Date(stats.targetEndDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                    </p>
                  )}
                </div>
                <div className="bg-[#EFF6FF] text-[#2563EB] px-3 py-1.5 rounded-xl flex items-center gap-1.5 shadow-sm border border-[#DBEAFE]">
                  <FiGift className="w-4 h-4 animate-[bounce_2s_infinite]" />
                  <span className="font-extrabold text-[15px]">₹{stats.monthlyTargetBonus.toLocaleString()}</span>
                </div>
              </div>

              <div className="mb-2">
                <div className="flex justify-between text-[13px] font-bold mb-2.5">
                  <span className="text-[#00B48A]">{stats.targetCompletedJobs} Completed</span>
                  <span className="text-gray-400">{Math.max(0, stats.monthlyTarget - stats.targetCompletedJobs)} Remaining</span>
                </div>
                <div className="w-full bg-gray-100 rounded-full h-3 shadow-inner overflow-hidden border border-gray-200">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#00A699] to-[#00E5B5] relative transition-all duration-1000 ease-out"
                    style={{ width: `${Math.min(100, (stats.targetCompletedJobs / stats.monthlyTarget) * 100)}%` }}
                  >
                    <div className="absolute top-0 right-0 bottom-0 w-4 bg-white/20 animate-[shimmer_2s_infinite]" />
                  </div>
                </div>
              </div>

              {stats.targetCompletedJobs >= stats.monthlyTarget && (
                <div className="mt-4 bg-[#E6F8F3] border border-[#00B48A]/30 text-[#00A699] px-3 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2">
                  <FiCheckCircle className="w-4 h-4 shrink-0" /> Target Achieved! Bonus unlocked.
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Achievements Section */}
        <div className="px-4 pt-2 pb-4">
          <div className="flex items-center mb-3">
            <h2 className="text-[#1E3A8A] text-lg font-bold">Achievements</h2>
          </div>

          <div className="flex gap-3 overflow-x-auto no-scrollbar pb-2">
            {stats.workerAchievements && stats.workerAchievements.length > 0 ? (
              stats.workerAchievements.map((achievement, idx) => {
                const Icon = ACHIEVEMENT_ICONS[achievement.icon] || FiStar;
                const isEarned = stats.completedJobs >= achievement.jobThreshold;

                const getTierColor = (tier) => {
                  switch (tier?.toLowerCase()) {
                    case 'bronze': return 'text-[#CD7F32]';
                    case 'silver': return 'text-[#9CA3AF]';
                    case 'gold': return 'text-[#F5B01B]';
                    case 'platinum': return 'text-[#64748B]';
                    case 'diamond': return 'text-[#06B6D4]';
                    default: return 'text-[#2563EB]';
                  }
                };
                
                const getTierStyle = (tier) => {
                  switch (tier?.toLowerCase()) {
                    case 'bronze': return 'text-[#CD7F32] bg-[#CD7F32]/15';
                    case 'silver': return 'text-[#9CA3AF] bg-[#9CA3AF]/15';
                    case 'gold': return 'text-[#F5B01B] bg-[#F5B01B]/15';
                    case 'platinum': return 'text-[#64748B] bg-[#64748B]/15';
                    case 'diamond': return 'text-[#06B6D4] bg-[#06B6D4]/15';
                    default: return 'text-[#2563EB] bg-[#EFF6FF]';
                  }
                };

                return (
                  <div key={idx} className={`group min-w-[130px] rounded-2xl p-4 shadow-sm border flex flex-col items-center justify-center text-center transition-all duration-300 hover:-translate-y-1 hover:shadow-md cursor-pointer ${isEarned ? 'bg-white border-gray-100' : 'bg-gray-50 border-gray-200 opacity-70'}`}>
                    <div className={`w-12 h-12 rounded-full flex items-center justify-center mb-3 relative transition-transform duration-300 group-hover:scale-110 ${isEarned ? getTierStyle(achievement.tier) : 'bg-gray-200 text-gray-400'}`}>
                      <Icon className={`w-6 h-6 ${isEarned && (achievement.icon === 'FiStar' || achievement.icon === 'FiCheckCircle') ? 'fill-current' : ''}`} />
                      {!isEarned && (
                        <div className="absolute -bottom-1 -right-1 bg-white rounded-full p-0.5 shadow-sm">
                          <FiLock className="w-3 h-3 text-gray-400" />
                        </div>
                      )}
                    </div>
                    <h3 className={`text-[13px] font-bold leading-tight mb-1 ${isEarned ? 'text-[#1E3A8A]' : 'text-gray-500'}`}>{achievement.title}</h3>
                    <p className={`text-[11px] font-bold ${isEarned ? getTierColor(achievement.tier) : 'text-gray-400'}`}>{achievement.tier}</p>
                    {!isEarned && (
                      <p className="text-[9px] text-gray-400 font-medium mt-1">
                        {Math.max(0, achievement.jobThreshold - stats.completedJobs)} jobs left
                      </p>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="text-gray-400 text-xs italic px-2 py-4">No achievements configured yet</div>
            )}
          </div>
        </div>

        {/* Quick Actions Section */}
        <div className="px-4 pt-2 pb-6">
          <div className="bg-white rounded-3xl p-5 shadow-sm border border-gray-100">
            <h2 className="text-[#1E3A8A] text-lg font-bold mb-4">Quick Actions</h2>
            <div className={`grid ${flags.workerRazorpay !== false ? 'grid-cols-4' : 'grid-cols-3'} gap-2`}>
              <div onClick={() => navigate('/worker/jobs')} className="flex flex-col items-center gap-2 cursor-pointer group">
                <div className="w-14 h-14 rounded-2xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center transition-transform group-hover:scale-105">
                  <FiClipboard className="w-6 h-6" />
                </div>
                <span className="text-[11px] font-bold text-[#1E3A8A] text-center leading-tight">My Jobs</span>
              </div>

              {flags.workerRazorpay !== false && (
                <div onClick={() => navigate('/worker/wallet')} className="flex flex-col items-center gap-2 cursor-pointer group">
                  <div className="w-14 h-14 rounded-2xl bg-[#E6F8F3] text-[#00A699] flex items-center justify-center transition-transform group-hover:scale-105">
                    <FaWallet className="w-6 h-6" />
                  </div>
                  <span className="text-[11px] font-bold text-[#1E3A8A] text-center leading-tight">Wallet</span>
                </div>
              )}

              <div onClick={() => navigate('/worker/support')} className="flex flex-col items-center gap-2 cursor-pointer group">
                <div className="w-14 h-14 rounded-2xl bg-red-50 text-red-500 flex items-center justify-center transition-transform group-hover:scale-105">
                  <FiHeadphones className="w-6 h-6" />
                </div>
                <span className="text-[11px] font-bold text-[#1E3A8A] text-center leading-tight">Support</span>
              </div>

              <div onClick={() => navigate('/worker/training')} className="flex flex-col items-center gap-2 cursor-pointer group">
                <div className="w-14 h-14 rounded-2xl bg-blue-50 text-blue-500 flex items-center justify-center transition-transform group-hover:scale-105">
                  <FiBook className="w-6 h-6" />
                </div>
                <span className="text-[11px] font-bold text-[#1E3A8A] text-center leading-tight">Training</span>
              </div>
            </div>
          </div>
        </div>

        {/* Refer & Earn Banner */}
        {stats.workerReferralCode && stats.workerReferralBonusReferrer > 0 && (
          <div className="px-4 pb-6">
            <div className="bg-[#1e3a8a] rounded-3xl p-6 relative overflow-hidden">
              <div className="absolute right-0 bottom-0 opacity-10">
                <svg width="120" height="120" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5s-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z" />
                </svg>
              </div>
              <div className="relative z-10">
                <p className="text-[#f97316] text-xs font-bold tracking-wider mb-2 uppercase">Refer & Earn</p>
                <h3 className="text-white text-xl font-extrabold mb-1">
                  Invite a Partner. Earn ₹{stats.workerReferralBonusReferrer}
                </h3>
                <p className="text-blue-200 text-sm mb-4">
                  Share code <span className="font-mono font-bold text-white">{stats.workerReferralCode}</span>
                </p>
                <div className="flex gap-3">
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(stats.workerReferralCode);
                      import('react-hot-toast').then(({ toast }) => toast.success('Code Copied!'));
                    }}
                    className="bg-white text-[#1e3a8a] px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 active:scale-95 transition-transform"
                  >
                    <FiClipboard className="w-4 h-4" /> Copy Code
                  </button>
                  <button
                    onClick={() => {
                      const text = `Join me on Get Right Home! Use my referral code: ${stats.workerReferralCode} to get a bonus when you join. Sign up here: https://getrighthome.com/worker/signup`;
                      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
                    }}
                    className="bg-[#25D366] text-white px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 active:scale-95 transition-transform"
                  >
                    <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" /></svg>
                    Share
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Announcements Section */}
        <div className="px-4 pt-4 pb-6">
          <h2 className="text-[#1E3A8A] text-lg font-bold mb-4">Announcements</h2>
          <div className="space-y-3">
            {[
              {
                id: 1,
                title: 'Diwali Bonus Program',
                desc: 'Complete 50 jobs in October and win ₹10,000 bonus!',
                time: 'Today',
                icon: FiGift
              },
              {
                id: 2,
                title: 'New Safety Guidelines',
                desc: 'Please review updated safety protocols in Training Center.',
                time: 'Yesterday',
                icon: FiBell
              },
              {
                id: 3,
                title: 'Weekend Surge Pricing',
                desc: 'Earn 1.5x on weekend jobs this month.',
                time: '3 days ago',
                icon: FiTag
              }
            ].map((announcement) => {
              const Icon = announcement.icon;
              return (
                <div key={announcement.id} className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 flex gap-4 items-start">
                  <div className="w-12 h-12 rounded-full bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h3 className="text-[#1E3A8A] font-bold text-sm mb-0.5 truncate">{announcement.title}</h3>
                    <p className="text-gray-500 text-xs leading-relaxed">{announcement.desc}</p>
                  </div>
                  <span className="text-gray-400 text-[10px] font-medium shrink-0 pt-1">{announcement.time}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Recent Jobs Section */}
        <div className="px-4 pt-4 pb-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-bold text-gray-800">Recent Jobs</h2>
            {recentJobs.length > 0 && (
              <button
                onClick={() => navigate('/worker/jobs')}
                className="px-4 py-2 rounded-lg font-semibold text-sm transition-all duration-300 active:scale-95 text-white"
                style={{
                  background: `linear-gradient(135deg, ${'#3B82F6'} 0%, ${'#3B82F6'}dd 100%)`,
                  boxShadow: `0 4px 12px ${'#3B82F6'}40, 0 2px 6px ${'#3B82F6'}30`,
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.transform = 'translateY(-2px)';
                  e.currentTarget.style.boxShadow = `0 6px 16px ${'#3B82F6'}50, 0 3px 8px ${'#3B82F6'}40`;
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.transform = 'translateY(0)';
                  e.currentTarget.style.boxShadow = `0 4px 12px ${'#3B82F6'}40, 0 2px 6px ${'#3B82F6'}30`;
                }}
              >
                View All
              </button>
            )}
          </div>
          {recentJobs.length > 0 ? (
            <div className="space-y-3">
              {recentJobs.map((job, index) => {
                // Alternating colors
                const isDarkBlue = index % 2 === 0;
                const accentColor = isDarkBlue ? '#3B82F6' : '#60A5FA';

                return (
                  <div
                    key={job.id}
                    onClick={() => navigate(`/worker/job/${job.id}`)}
                    className="bg-white rounded-xl shadow-lg cursor-pointer active:scale-98 transition-all duration-200 relative overflow-hidden"
                    style={{
                      boxShadow: '0 4px 12px rgba(0, 0, 0, 0.1), 0 2px 6px rgba(0, 0, 0, 0.08)',
                      border: '1px solid rgba(0, 0, 0, 0.1)',
                    }}
                  >
                    {/* Left accent border */}
                    <div
                      className="absolute left-0 top-0 bottom-0 w-1.5 rounded-l-xl"
                      style={{
                        background: `linear-gradient(180deg, ${accentColor} 0%, ${accentColor}dd 100%)`,
                      }}
                    />

                    {/* Compact Content */}
                    <div className="px-3 py-2.5">
                      <div className="flex items-center gap-3">
                        {/* Profile Image Circle */}
                        <div
                          className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 overflow-hidden"
                          style={{
                            border: `2.5px solid ${accentColor}40`,
                            boxShadow: `0 2px 8px ${accentColor}40, inset 0 1px 0 rgba(255, 255, 255, 0.4)`,
                            background: `linear-gradient(135deg, ${accentColor}20 0%, ${accentColor}10 100%)`,
                          }}
                        >
                          <FiUser className="w-5 h-5" style={{ color: accentColor }} />
                        </div>

                        {/* Main Content */}
                        <div className="flex-1 min-w-0">
                          {/* Name and Service in one line */}
                          <div className="flex items-center gap-2 mb-1.5">
                            <p className="text-sm font-bold text-gray-800 truncate">{job.customerName}</p>
                            <span
                              className="text-xs font-bold px-2 py-0.5 rounded-lg shrink-0"
                              style={{
                                background: `linear-gradient(135deg, ${accentColor} 0%, ${accentColor}dd 100%)`,
                                color: '#FFFFFF',
                                boxShadow: `0 2px 5px ${hexToRgba(accentColor, 0.3)}`,
                              }}
                            >
                              {job.serviceType || 'Service'}
                            </span>
                          </div>

                          {/* Address, Time, Status in one line */}
                          <div className="flex items-center gap-2 flex-wrap">
                            <div
                              className="flex items-center gap-1 px-2 py-0.5 rounded"
                              style={{
                                background: 'rgba(0, 166, 166, 0.1)',
                                border: '1px solid rgba(0, 166, 166, 0.2)',
                              }}
                            >
                              <FiMapPin className="w-3 h-3" style={{ color: '#3B82F6' }} />
                              <span className="text-xs font-semibold text-gray-700 truncate max-w-[100px]">{job.location}</span>
                            </div>
                            <div
                              className="flex items-center gap-1 px-2 py-0.5 rounded"
                              style={{
                                background: 'rgba(245, 158, 11, 0.1)',
                                border: '1px solid rgba(245, 158, 11, 0.2)',
                              }}
                            >
                              <FiClock className="w-3 h-3 text-blue-500" />
                              <span className="text-xs font-semibold text-gray-700">
                                {job.scheduledDate ? new Date(job.scheduledDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ', ' : ''}
                                {job.scheduledTime || 'ASAP'}
                              </span>
                            </div>
                            <span
                              className="text-xs font-bold px-2 py-0.5 rounded-full"
                              style={{
                                background: `${accentColor}15`,
                                color: accentColor,
                                border: `1px solid ${accentColor}30`,
                              }}
                            >
                              {getStatusLabel(job.status)}
                            </span>
                          </div>
                        </div>

                        {/* Navigate Button */}
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate(`/worker/job/${job.id}`);
                          }}
                          className="p-2 rounded-lg shrink-0 transition-all duration-300 active:scale-95"
                          style={{
                            background: `linear-gradient(135deg, ${accentColor} 0%, ${accentColor}dd 100%)`,
                            boxShadow: `0 3px 10px ${hexToRgba(accentColor, 0.3)}, 0 2px 5px ${hexToRgba(accentColor, 0.2)}`,
                          }}
                          onMouseEnter={(e) => {
                            e.currentTarget.style.transform = 'scale(1.1)';
                            e.currentTarget.style.boxShadow = `0 5px 14px ${hexToRgba(accentColor, 0.4)}, 0 3px 7px ${hexToRgba(accentColor, 0.3)}`;
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.transform = 'scale(1)';
                            e.currentTarget.style.boxShadow = `0 3px 10px ${hexToRgba(accentColor, 0.3)}, 0 2px 5px ${hexToRgba(accentColor, 0.2)}`;
                          }}
                        >
                          <FiArrowRight className="w-4 h-4" style={{ color: '#FFFFFF' }} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div
              className="bg-white rounded-xl p-8 text-center shadow-md"
              style={{
                boxShadow: '0 4px 12px rgba(0, 0, 0, 0.1)',
              }}
            >
              <FiBriefcase className="w-16 h-16 mx-auto mb-4 text-gray-300" />
              <p className="text-gray-600 font-semibold mb-2">No jobs assigned yet</p>
              <p className="text-sm text-gray-500">
                You'll see assigned jobs here when partners or admin assign work to you
              </p>
            </div>
          )}
        </div>
      </main>


      {/* Emergency SOS Modal — silent alert only, never places a call */}
      {showEmergencyModal && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="bg-white w-full max-w-sm rounded-3xl overflow-hidden shadow-2xl">
            <div className="bg-red-600 px-5 py-4 flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                <FiAlertTriangle className="w-5 h-5 text-white" />
              </div>
              <div className="flex-1">
                <h3 className="text-white font-black text-base leading-tight">Emergency SOS</h3>
                <p className="text-red-100 text-[11px]">This silently alerts admin — no call is made</p>
              </div>
              <button
                onClick={() => setShowEmergencyModal(false)}
                disabled={sendingEmergency}
                className="p-1.5 bg-white/10 hover:bg-white/20 rounded-full text-white active:scale-95 transition-all disabled:opacity-50"
              >
                <FiX className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5">
              <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1.5 block">
                Message to admin
              </label>
              <textarea
                value={emergencyMessage}
                onChange={(e) => setEmergencyMessage(e.target.value)}
                disabled={sendingEmergency}
                rows={4}
                className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-800 outline-none focus:ring-2 focus:ring-red-200 focus:border-red-400 resize-none disabled:opacity-60"
                placeholder="Describe what's happening..."
              />
              <p className="text-[10px] text-gray-400 mt-1.5">
                A default message is filled in — send as-is or edit it. Your current location is shared if available.
              </p>
              <button
                onClick={handleSendEmergencyAlert}
                disabled={sendingEmergency || !emergencyMessage.trim()}
                className="w-full mt-4 py-3.5 rounded-xl bg-red-600 text-white font-bold text-sm flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-50"
              >
                {sendingEmergency ? 'Sending...' : <><FiSend className="w-4 h-4" /> Send Alert to Admin</>}
              </button>
            </div>
          </div>
        </div>
      )}



      {/* Worker Offline Leave Request Modal */}
      <WorkerOfflineModal
        isOpen={offlineModalOpen}
        onClose={() => setOfflineModalOpen(false)}
        onSubmitRequest={handleSubmitOfflineRequest}
        submitting={submittingOffline}
      />
    </div>
  );
};

export default Dashboard;
