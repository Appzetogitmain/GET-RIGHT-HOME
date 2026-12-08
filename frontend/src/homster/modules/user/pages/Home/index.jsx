import React, { useState, useEffect, useLayoutEffect, lazy, Suspense } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { themeColors } from '../../../../theme';
import Header from '../../components/layout/Header';
import BottomNav from '../../components/layout/BottomNav';
import SearchBar from './components/SearchBar';
import ServiceCategories from './components/ServiceCategories';
import { publicCatalogService } from '../../../../services/catalogService';
import { useCart } from '../../../../context/CartContext';
import { useCity } from '../../../../context/CityContext';
import { toast } from 'react-hot-toast';
import { registerFCMToken } from '../../../../services/pushNotificationService';
import { motion } from 'framer-motion';
import { createVipOrder, verifyVipPayment } from '../services/planService';
import useFeatureFlags from '../../../../hooks/useFeatureFlags';
import { userService } from '../../../../services/apiService';

// Lazy load heavy components for better initial load performance
import PromoCarousel from './components/PromoCarousel';
// Lazy load OTHER heavy components
const NewAndNoteworthy = lazy(() => import('./components/NewAndNoteworthy'));
const MostBookedServices = lazy(() => import('./components/MostBookedServices'));
const CuratedServices = lazy(() => import('./components/CuratedServices'));
const ServiceSectionWithRating = lazy(() => import('./components/ServiceSectionWithRating'));
const Banner = lazy(() => import('./components/Banner'));
const ReferEarnSection = lazy(() => import('./components/ReferEarnSection'));
import CategoryModal from './components/CategoryModal';
import SearchOverlay from './components/SearchOverlay';
import LogoLoader from '../../../../components/common/LogoLoader';
import AddressSelectionModal from '../Checkout/components/AddressSelectionModal';
import ScrapPromotionCard from './components/ScrapPromotionCard';
import DebugConsole from '../../components/common/DebugConsole';
import ActiveBookingCard from './components/ActiveBookingCard';



const toAssetUrl = (url) => {
  if (!url) return '';
  const clean = url.replace('/api/upload', '/upload');
  if (clean.startsWith('http')) return clean;
  const base = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000').replace(/\/api$/, '');
  return `${base}${clean.startsWith('/') ? '' : '/'}${clean}`;
};

const FaqItem = ({ faq }) => {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden transition-all duration-300">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left font-semibold text-gray-800 hover:bg-gray-50 transition-colors"
      >
        <span className="text-sm lg:text-base">{faq.question}</span>
        <svg
          className={`w-5 h-5 text-gray-500 transition-transform duration-300 flex-shrink-0 ${isOpen ? 'rotate-180' : ''}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      <div
        className={`transition-all duration-300 ease-in-out overflow-hidden ${isOpen ? 'max-h-[500px] border-t border-gray-50' : 'max-h-0'
          }`}
      >
        <div className="px-5 py-4 text-sm text-gray-500 leading-relaxed bg-gray-50/50">
          {faq.answer}
        </div>
      </div>
    </div>
  );
};

const Home = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [address, setAddress] = useState(localStorage.getItem('currentAddress') || 'Select Location');
  const [isAddressModalOpen, setIsAddressModalOpen] = useState(false);
  const [houseNumber, setHouseNumber] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isLocationSupported, setIsLocationSupported] = useState(true);
  const [isZoneSupported, setIsZoneSupported] = useState(true);
  const [zoneMessage, setZoneMessage] = useState('');
  const [detectedCityName, setDetectedCityName] = useState(localStorage.getItem('currentCity') || null);


  const { cartCount, addToCart } = useCart();
  const { currentCity, cities, selectCity, loading: cityLoading } = useCity();

  // Clean up legacy storage keys on mount
  useEffect(() => {
    ['userAddress', 'detectedCity', 'user_formatted_address', 'user_city'].forEach(key => localStorage.removeItem(key));
  }, []);

  // Sync detectedCityName with Address on mount/update if not already set
  useEffect(() => {
    if (address && address !== 'Select Location' && cities && cities.length > 0) {
      const foundCity = cities.find(c =>
        address.toLowerCase().includes(c.name.toLowerCase())
      );
      if (foundCity) {
        if (detectedCityName !== foundCity.name) {
          setDetectedCityName(foundCity.name);
          localStorage.setItem('currentCity', foundCity.name);
        }
      } else {
        // Address is present but doesn't contain any supported city name
        // Try to parse ANY city from the address string (e.g. "Bhopal")
        const parts = address.split(',').map(p => p.trim());
        // Usually city is 2nd or 3rd to last in Google address strings
        const cityCandidate = parts.length > 2 ? parts[parts.length - 3] : (parts.length > 1 ? parts[parts.length - 2] : parts[0]);

        if (detectedCityName !== cityCandidate) {
          setDetectedCityName(cityCandidate);
          localStorage.setItem('currentCity', cityCandidate);
        }
        setIsLocationSupported(false);
      }
    }
  }, [address, cities, detectedCityName]);

  // Validate city whenever detected name or cities list changes
  useEffect(() => {
    if (!detectedCityName || !cities || cities.length === 0) return;

    const matchedCity = cities.find(c =>
      c.name.toLowerCase() === detectedCityName.toLowerCase() ||
      c.name.toLowerCase().includes(detectedCityName.toLowerCase()) ||
      detectedCityName.toLowerCase().includes(c.name.toLowerCase())
    );

    if (matchedCity) {
      setIsLocationSupported(true);
      const matchedId = matchedCity._id || matchedCity.id;
      const currentId = currentCity?._id || currentCity?.id;

      if (!cityLoading && currentId && matchedId !== currentId) {
        selectCity(matchedCity);
        toast.success(`Location updated to ${matchedCity.name}`);
        setTimeout(() => {
          window.location.reload();
        }, 500);
      }
    } else {
      setIsLocationSupported(false);
      if (currentCity) selectCity(null);
    }
  }, [detectedCityName, cities, currentCity, cityLoading]);


  const handleAddressSave = (savedHouseNumber, locationObj) => {
    if (locationObj) {
      const newAddress = locationObj.address;
      setAddress(newAddress);
      localStorage.setItem('currentAddress', newAddress);

      if (locationObj.lat && locationObj.lng) {
        localStorage.setItem('currentLat', locationObj.lat);
        localStorage.setItem('currentLng', locationObj.lng);
        publicCatalogService.invalidateCache(); // catalog is zone-wise; refetch for the new location
      }

      // Try to parse city from location object (Google Places)
      const components = locationObj.components || locationObj.address_components;
      let city = '';
      if (components) {
        const getComponent = (type) => components.find(c => c.types.includes(type))?.long_name || '';
        city = getComponent('locality') || getComponent('administrative_area_level_2');
      }

      // Fallback city parsing from address string if components failed
      if (!city && newAddress) {
        const parts = newAddress.split(',').map(p => p.trim());
        city = parts.length > 2 ? parts[parts.length - 3] : (parts.length > 1 ? parts[parts.length - 2] : parts[0]);
      }

      if (city) {
        setDetectedCityName(city);
        localStorage.setItem('currentCity', city);

        // Immediate update of selected city if supported
        if (cities && cities.length > 0) {
          const matchedCity = cities.find(c =>
            c.name.toLowerCase() === city.toLowerCase() ||
            c.name.toLowerCase().includes(city.toLowerCase()) ||
            city.toLowerCase().includes(c.name.toLowerCase())
          );
          if (matchedCity) {
            selectCity(matchedCity);
          } else {
            selectCity(null);
          }
        }

        toast.success(`Location set to ${city}`);
        setTimeout(() => {
          window.location.reload();
        }, 500);
      }
    }
    setHouseNumber(savedHouseNumber);
    setIsAddressModalOpen(false);
  };

  // Auto-detect location on mount
  useEffect(() => {
    const autoDetectLocation = async () => {
      if (navigator.geolocation) {
        if (address === 'Select Location') {
          navigator.geolocation.getCurrentPosition(
            async (position) => {
              try {
                const { latitude, longitude } = position.coords;
                localStorage.setItem('currentLat', latitude);
                localStorage.setItem('currentLng', longitude);
                publicCatalogService.invalidateCache();
                const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
                const response = await fetch(
                  `https://maps.googleapis.com/maps/api/geocode/json?latlng=${latitude},${longitude}&key=${apiKey}`
                );
                const data = await response.json();

                if (data.status === 'OK' && data.results.length > 0) {
                  const result = data.results[0];
                  const getComponent = (type) =>
                    result.address_components.find(c => c.types.includes(type))?.long_name || '';

                  const area = getComponent('sublocality_level_1') || getComponent('neighborhood') || getComponent('locality');
                  const city = getComponent('locality') || getComponent('administrative_area_level_2');
                  const state = getComponent('administrative_area_level_1');

                  const formattedAddress = `${area}, ${city}, ${state}`;
                  setAddress(formattedAddress);
                  localStorage.setItem('currentAddress', formattedAddress);

                  if (city) {
                    setDetectedCityName(city);
                    localStorage.setItem('currentCity', city);

                    // Immediate update of selected city if supported
                    if (cities && cities.length > 0) {
                      const matchedCity = cities.find(c =>
                        c.name.toLowerCase() === city.toLowerCase() ||
                        c.name.toLowerCase().includes(city.toLowerCase()) ||
                        city.toLowerCase().includes(c.name.toLowerCase())
                      );
                      if (matchedCity) {
                        selectCity(matchedCity);
                      } else {
                        selectCity(null);
                      }
                    }
                  }
                }
              } catch (error) {
                // Silent fail
              }
            },
            (error) => {
              console.log("GPS Error:", error);
            },
            {
              enableHighAccuracy: true,
              timeout: 5000,
              maximumAge: 0
            }
          );
        }
      }
    };

    autoDetectLocation();

    // Register FCM token for user to receive push notifications
    registerFCMToken('user', true).catch(err => {/* Silent fail */ });
  }, []);

  // Check Zone Availability whenever Lat/Lng changes
  useEffect(() => {
    const lat = localStorage.getItem('currentLat');
    const lng = localStorage.getItem('currentLng');

    if (lat && lng) {
      const checkZone = async () => {
        try {
          // Temporarily use import axios from 'axios' inside effect if not imported at top
          // Actually, we can use fetch here to keep it simple
          const res = await fetch(`/api/zones/check-service?lat=${lat}&lng=${lng}`);
          const data = await res.json();
          if (data.success) {
            setIsZoneSupported(data.isAvailable);
            if (!data.isAvailable) {
              setZoneMessage(data.message || 'Service is not available in your zone currently');
            }
          }
        } catch (error) {
          console.error("Zone check failed:", error);
        }
      };
      checkZone();
    }
  }, [address]); // Re-run if address changes


  const featureFlags = useFeatureFlags();
  const [categories, setCategories] = useState([]);
  const [homeContent, setHomeContent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [vipLoading, setVipLoading] = useState(false);
  const [userIsVip, setUserIsVip] = useState(() => {
    try {
      const u = JSON.parse(localStorage.getItem('userData') || '{}');
      return u.isVip === true && u.vipExpiry && new Date(u.vipExpiry) > new Date();
    } catch { return false; }
  });

  // Fetch latest profile to ensure VIP status is synced
  useEffect(() => {
    const fetchUserProfile = async () => {
      try {
        const token = localStorage.getItem('token') || localStorage.getItem('accessToken');
        if (token) {
          const res = await userService.getProfile();
          // Handle both {success, user} and flat user object response formats
          const userData = res?.user || (res?._id ? res : null);
          if (userData) {
            const isActive = userData.isVip === true && userData.vipExpiry && new Date(userData.vipExpiry) > new Date();
            setUserIsVip(isActive);
            // Sync with localStorage
            const stored = JSON.parse(localStorage.getItem('userData') || '{}');
            stored.isVip = userData.isVip;
            stored.vipExpiry = userData.vipExpiry;
            localStorage.setItem('userData', JSON.stringify(stored));
          }
        }
      } catch (err) {
        console.error("Failed to sync profile:", err);
      }
    };
    fetchUserProfile();
  }, []);

  // Handle scroll separately (only when needed)
  useEffect(() => {
    if (location.state?.scrollToTop) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      window.history.replaceState({}, '', location.pathname);
    }
  }, [location.state?.scrollToTop, location.pathname]);

  const [selectedCategory, setSelectedCategory] = useState(null);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);

  // Fetch categories and home content on mount (and when city changes)
  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);
        const cityId = currentCity?._id || currentCity?.id;

        const response = await publicCatalogService.getHomeData(cityId);

        if (response.success) {
          if (response.categories) {
            const mappedCategories = response.categories.map(cat => ({
              id: cat.id,
              title: cat.title,
              slug: cat.slug,
              icon: toAssetUrl(cat.icon),
              hasSaleBadge: cat.hasSaleBadge,
              badge: cat.badge
            }));
            setCategories(mappedCategories);
          }

          if (response.homeContent) {
            setHomeContent(response.homeContent);
          }
        }

        setLoading(false);
      } catch (error) {
        setLoading(false);
      }
    };

    fetchData();
  }, [currentCity]);
  // Open category modal from navigation state (e.g. from Cart 'Add Services')
  useEffect(() => {
    if (!loading && categories.length > 0 && (location.state?.openCategoryId || location.state?.openCategoryName)) {
      const targetId = location.state.openCategoryId;
      const targetName = location.state.openCategoryName;

      const cat = categories.find(c =>
        (targetId && (c.id === targetId || c._id === targetId)) ||
        (targetName && c.title === targetName)
      );

      if (cat) {
        handleCategoryClick(cat);
        // Clear state to prevent reopening on subsequent renders/refreshes
        window.history.replaceState({}, '', location.pathname);
      }
    }
  }, [loading, categories, location.state]);

  const handleSearch = (query) => {
    // Navigate to search results page
  };

  const handleCategoryClick = (category) => {
    setSelectedCategory(category);
    setIsCategoryModalOpen(true);
  };

  // VIP Membership BUY handler
  const handleBuyVip = async () => {
    const token = localStorage.getItem('token') || localStorage.getItem('accessToken') || localStorage.getItem('userToken');
    const currentUser = JSON.parse(localStorage.getItem('userData') || localStorage.getItem('user') || 'null');
    if (!token && !currentUser) {
      toast.error('Please login to buy VIP membership');
      navigate('/auth/login');
      return;
    }

    if (userIsVip) {
      toast.success('You already have an active VIP membership!');
      return;
    }

    // Ensure Razorpay is loaded
    const loadRazorpay = () => new Promise((resolve) => {
      if (window.Razorpay) return resolve(true);
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });

    try {
      setVipLoading(true);
      toast.loading('Initializing payment...');

      // Admin switched Razorpay OFF: the server activates VIP without payment.
      const paymentOff = featureFlags.userRazorpay === false;
      const isLoaded = paymentOff ? true : await loadRazorpay();
      if (!isLoaded || (!paymentOff && !window.Razorpay)) {
        toast.dismiss();
        toast.error('Payment gateway failed to load. Check internet connection.');
        setVipLoading(false);
        return;
      }

      const cityId = currentCity?._id || currentCity?.id;
      const orderRes = await createVipOrder(cityId);
      toast.dismiss();

      if (!orderRes.success) {
        toast.error(orderRes.message || 'Failed to create payment order');
        setVipLoading(false);
        return;
      }

      if (orderRes.free) {
        setUserIsVip(true);
        const stored = JSON.parse(localStorage.getItem('userData') || '{}');
        stored.isVip = true;
        stored.vipExpiry = orderRes.vip?.vipExpiry;
        localStorage.setItem('userData', JSON.stringify(stored));
        toast.success('🎉 VIP Membership Activated! Enjoy your discounts.');
        setVipLoading(false);
        return;
      }

      // Public Key ID comes from the backend (/users/vip/purchase); never from VITE_* env.
      const razorpayKey = orderRes.key;
      if (!razorpayKey) {
        toast.error('Payment key not configured.');
        setVipLoading(false);
        return;
      }

      const { vipDurationDays } = orderRes.order;
      const userData = JSON.parse(localStorage.getItem('userData') || '{}');

      const options = {
        key: razorpayKey,
        amount: orderRes.order.amount,
        currency: orderRes.order.currency || 'INR',
        order_id: orderRes.order.id,
        name: ' Get Right Home',
        description: `VIP Membership - ${vipDurationDays || 56} Days`,
        handler: async (response) => {
          try {
            toast.loading('Activating VIP membership...');
            const verifyRes = await verifyVipPayment({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
              vipDurationDays: vipDurationDays || 56
            });
            toast.dismiss();

            if (verifyRes.success) {
              setUserIsVip(true);
              const stored = JSON.parse(localStorage.getItem('userData') || '{}');
              stored.isVip = true;
              stored.vipExpiry = verifyRes.vip?.vipExpiry;
              localStorage.setItem('userData', JSON.stringify(stored));
              toast.success('🎉 VIP Membership Activated! Enjoy your discounts.');
            } else {
              toast.error(verifyRes.message || 'Activation failed. Contact support.');
            }
          } catch (err) {
            toast.dismiss();
            toast.error('Payment verification failed. Contact support.');
          } finally {
            setVipLoading(false);
          }
        },
        prefill: {
          name: userData.name || '',
          contact: userData.phone || ''
        },
        theme: {
          color: '#C8960C'
        },
        modal: {
          ondismiss: () => setVipLoading(false)
        }
      };

      const rzp = new window.Razorpay(options);
      rzp.on('payment.failed', () => {
        toast.error('Payment failed. Please try again.');
        setVipLoading(false);
      });
      rzp.open();

    } catch (err) {
      toast.dismiss();
      console.error('VIP Buy error:', err);
      toast.error('Something went wrong. Please try again.');
      setVipLoading(false);
    }
  };


  const handlePromoClick = (promo) => {
    if (promo.targetCategoryId) {
      const cat = categories.find(c => (c.id === promo.targetCategoryId || c._id === promo.targetCategoryId));
      if (cat) {
        handleCategoryClick(cat);
        return;
      }
    }
    if (promo.route && !promo.slug) {
      if (promo.scrollToSection) {
        navigate(promo.route, {
          state: { scrollToSection: promo.scrollToSection }
        });
      } else {
        navigate(promo.route);
      }
    }
  };

  const handleServiceClick = (service) => {
    if (!service) return;
    if (service.targetCategoryId) {
      const cat = categories.find(c => (c.id === service.targetCategoryId || c._id === service.targetCategoryId));
      if (cat) {
        handleCategoryClick(cat);
        return;
      }
    }
    // Fallback if no targetCategoryId but has slug/title, we no longer navigate to slug
  };

  const handleAddClick = async (service) => {
    try {
      if (service.targetCategoryId) {
        const cat = categories.find(c => c.id === service.targetCategoryId);
        if (cat) {
          handleCategoryClick(cat);
          return;
        }
      }

      if (service.serviceId && service.categoryId) {
        const cartItemData = {
          serviceId: service.serviceId,
          categoryId: service.categoryId,
          title: service.title,
          description: service.subtitle || service.description || '',
          icon: service.image || '',
          category: service.category || 'Service',
          price: parseInt(service.price?.toString().replace(/,/g, '') || 0),
          originalPrice: service.originalPrice ? parseInt(service.originalPrice.toString().replace(/,/g, '')) : null,
          unitPrice: parseInt(service.price?.toString().replace(/,/g, '') || 0),
          serviceCount: 1,
          rating: service.rating || "4.8",
          reviews: service.reviews || "10k+",
          vendorId: service.vendorId || null,
          sectionId: service.sectionId || null // VITAL: Added for plan benefits
        };

        const response = await addToCart(cartItemData);
        if (response.success) {
          toast.success(`${service.title} added to cart!`);
          navigate('/user/cart');
        } else {
          toast.error(response.message || 'Failed to add to cart');
        }
      } else {
        if (service.targetCategoryId) {
          const cat = categories.find(c => (c.id === service.targetCategoryId || c._id === service.targetCategoryId));
          if (cat) {
            handleCategoryClick(cat);
          } else {
            toast.error('Unable to add this service to cart.');
          }
        } else {
          toast.error('Unable to add this service to cart.');
        }
      }
    } catch (error) {
      toast.error('Failed to add to cart. Please try again.');
    }
  };

  const handleReferClick = () => {
    navigate('/user/rewards');
  };

  const handleLocationClick = () => {
    setIsAddressModalOpen(true);
  };

  // Animation Variants
  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: {
        staggerChildren: 0.1,
        delayChildren: 0.1
      }
    }
  };

  const itemVariants = {
    hidden: { opacity: 0, y: -20 },
    visible: {
      opacity: 1,
      y: 0,
      transition: {
        type: "spring",
        stiffness: 100,
        damping: 15
      }
    }
  };

  if (loading) {
    return <LogoLoader />;
  }

  return (
    <div className="min-h-screen pb-20 relative bg-white">
      {/* Refined Brand Mesh Gradient Background */}
      <div className="fixed inset-0 z-0 pointer-events-none">
        <div className="absolute inset-0"
          style={{
            background: `
              radial-gradient(at 0% 0%, ${themeColors?.brand?.teal || '#347989'}25 0%, transparent 70%),
              radial-gradient(at 100% 0%, ${themeColors?.brand?.yellow || '#D68F35'}20 0%, transparent 70%),
              radial-gradient(at 100% 100%, ${themeColors?.brand?.orange || '#BB5F36'}15 0%, transparent 75%),
              radial-gradient(at 0% 100%, ${themeColors?.brand?.teal || '#347989'}10 0%, transparent 70%),
              radial-gradient(at 50% 50%, ${themeColors?.brand?.teal || '#347989'}03 0%, transparent 100%),
              #FFFFFF
            `
          }}
        />
        {/* Elegant Dot Grid Pattern */}
        <div className="absolute inset-0 opacity-[0.04]"
          style={{
            backgroundImage: `radial-gradient(${themeColors?.brand?.teal || '#347989'} 0.8px, transparent 0.8px)`,
            backgroundSize: '32px 32px'
          }}
        />
      </div>

      <motion.div
        className="relative z-10"
        initial="hidden"
        animate="visible"
        variants={containerVariants}
      >
        <motion.div
          variants={itemVariants}
          className="backdrop-blur-xl sticky top-0 z-50 border-b border-black/[0.03] rounded-b-[24px] shadow-[0_4px_30px_rgba(0,0,0,0.03)] transition-all duration-300"
          style={{ backgroundColor: 'rgba(255, 255, 255, 0.4)' }}
        >
          <Header
            location={address}
            onLocationClick={handleLocationClick}
          />
          <div className="px-5 pb-5 pt-1 max-w-lg lg:max-w-2xl mx-auto w-full">
            <SearchBar onInputClick={() => setIsSearchOpen(true)} />
          </div>
        </motion.div>

        <main className="pt-6 space-y-8 pb-24 max-w-screen-xl mx-auto w-full">
          {!isLocationSupported ? (
            <div className="flex flex-col items-center justify-center pt-20 pb-10 px-6 text-center min-h-[60vh]">
              <div className="w-24 h-24 bg-red-50 rounded-full flex items-center justify-center mb-6">
                <svg className="w-12 h-12 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 3l18 18" />
                </svg>
              </div>
              <h2 className="text-xl font-bold text-gray-900 mb-2">
                Not service available in your city
              </h2>
              <p className="text-gray-500 max-w-xs mx-auto mb-8 font-medium">
                Please fast! We are coming soon.
              </p>
              <button
                onClick={() => setIsAddressModalOpen(true)}
                className="px-6 py-3 bg-primary-600 text-white rounded-xl font-semibold shadow-md hover:bg-primary-700 transition-all font-bold"
                style={{ backgroundColor: '#2874f0' }}
              >
                Change Location
              </button>
            </div>
          ) : !isZoneSupported ? (
            <div className="flex flex-col items-center justify-center pt-20 pb-10 px-6 text-center min-h-[60vh]">
              <div className="w-24 h-24 bg-orange-50 rounded-full flex items-center justify-center mb-6">
                <svg className="w-12 h-12 text-orange-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
              </div>
              <h2 className="text-xl font-bold text-gray-900 mb-2">
                Out of Service Area
              </h2>
              <p className="text-gray-500 max-w-xs mx-auto mb-8 font-medium">
                {zoneMessage || "Service is not available in your zone currently."}
              </p>
              <button
                onClick={() => setIsAddressModalOpen(true)}
                className="px-6 py-3 bg-primary-600 text-white rounded-xl font-semibold shadow-md hover:bg-primary-700 transition-all font-bold"
                style={{ backgroundColor: '#2874f0' }}
              >
                Change Location
              </button>
            </div>
          ) : (
            <>
              {/* Hero Section - Promo Carousel */}
              {homeContent?.isPromosVisible !== false && (
                <motion.section variants={itemVariants} className="relative z-0">
                  <PromoCarousel
                    promos={(homeContent?.promos || []).sort((a, b) => (a.order || 0) - (b.order || 0)).map(promo => ({
                      id: promo.id || promo._id,
                      title: promo.title || '',
                      subtitle: promo.subtitle || promo.description || '',
                      buttonText: promo.buttonText || 'Book now',
                      className: promo.gradientClass || 'from-[#00A6A6] to-[#008a8a]',
                      image: toAssetUrl(promo.imageUrl),
                      targetCategoryId: promo.targetCategoryId,
                      slug: promo.slug,
                      scrollToSection: promo.scrollToSection,
                      route: '/'
                    }))}
                    onPromoClick={handlePromoClick}
                  />
                </motion.section>
              )}

              {/* Categories Section */}
              {homeContent?.isCategoriesVisible !== false && (
                <motion.section variants={itemVariants} className="relative overflow-hidden">
                  <div className="absolute inset-0 bg-gradient-to-b from-blue-50/30 to-transparent pointer-events-none -z-10" />
                  <ServiceCategories
                    categories={categories}
                    onCategoryClick={handleCategoryClick}
                    onSeeAllClick={() => { }}
                  />
                </motion.section>
              )}

              {/* Scrap Promotion Section */}
              <motion.section variants={itemVariants}>
                <ScrapPromotionCard onClick={() => navigate('/user/scrap')} />
              </motion.section>

              {/* VIP Membership Section */}
              {featureFlags.userSubscription && homeContent?.isVipEnabled !== false && (
                <motion.section variants={itemVariants} className="px-4">
                  <div
                    className="relative overflow-hidden rounded-3xl"
                    style={{
                      background: 'linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%)'
                    }}
                  >
                    {/* Gold shimmer top border */}
                    <div className="absolute top-0 left-0 right-0 h-0.5" style={{ background: 'linear-gradient(90deg, transparent, #C8960C, #f5c518, #C8960C, transparent)' }} />

                    <div className="px-5 py-4">
                      {/* Header row */}
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2.5">
                          {/* V icon */}
                          <div className="w-9 h-9 rounded-xl flex items-center justify-center font-black text-base" style={{ background: 'linear-gradient(135deg, #C8960C, #f5c518)', color: '#1a1a2e' }}>
                            V+
                          </div>
                          <div>
                            <p className="text-[10px] font-black uppercase tracking-[0.2em]" style={{ color: '#C8960C' }}>VIP MEMBERSHIP</p>
                            <div className="flex items-baseline gap-1.5">
                              <span className="text-white text-xl font-black">₹{homeContent?.vipPrice || 199}</span>
                              <span className="text-gray-400 text-xs line-through">₹{homeContent?.vipOriginalPrice || 599}</span>
                              <span className="text-gray-400 text-xs">for {homeContent?.vipDurationDays || 56} days</span>
                            </div>
                          </div>
                        </div>

                        {/* BUY Button */}
                        {userIsVip ? (
                          <div className="px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider" style={{ background: 'rgba(200,150,12,0.15)', color: '#f5c518', border: '1px solid rgba(200,150,12,0.4)' }}>
                            ACTIVE ✓
                          </div>
                        ) : (
                          <button
                            id="vip-buy-btn"
                            onClick={handleBuyVip}
                            disabled={vipLoading}
                            className="px-5 py-2.5 rounded-xl text-sm font-black uppercase tracking-wider transition-all active:scale-95 disabled:opacity-50"
                            style={{ background: 'white', color: '#1a1a2e' }}
                          >
                            {vipLoading ? '...' : 'BUY'}
                          </button>
                        )}
                      </div>

                      {/* Benefit cards horizontal scroll */}
                      {(homeContent?.vipCards || []).length > 0 && (
                        <div className="flex gap-3 mt-4 overflow-x-auto pb-1 scrollbar-hide">
                          {homeContent.vipCards.map((card, idx) => (
                            <div
                              key={card.id || idx}
                              className="flex-shrink-0 rounded-2xl p-4 min-w-[150px]"
                              style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)' }}
                            >
                              <p className="text-[9px] font-black uppercase tracking-widest mb-1" style={{ color: '#C8960C' }}>{card.discountType || 'EXTRA'}</p>
                              <p className="text-2xl font-black text-white leading-none">{card.discount}%</p>
                              <p className="text-[10px] font-black text-white/60 mb-2">DISCOUNT</p>
                              <p className="text-[11px] font-semibold text-white/70 leading-snug">{card.caption}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </motion.section>
              )}


              {/* Curated Services */}
              {homeContent?.isCuratedVisible !== false && (
                <motion.div variants={itemVariants}>
                  <Suspense fallback={<div className="h-40 bg-gray-50 animate-pulse rounded-xl mx-4" />}>
                    <CuratedServices
                      services={(homeContent?.curated || []).sort((a, b) => (a.order || 0) - (b.order || 0)).map(item => ({
                        id: item.id || item._id,
                        title: item.title,
                        gif: toAssetUrl(item.gifUrl),
                        slug: item.slug,
                        targetCategoryId: item.targetCategoryId
                      }))}
                      onServiceClick={handleServiceClick}
                    />
                  </Suspense>
                </motion.div>
              )}

              {/* New & Noteworthy */}
              {homeContent?.isNoteworthyVisible !== false && (
                <motion.div variants={itemVariants}>
                  <Suspense fallback={<div className="h-40 bg-gray-50 animate-pulse rounded-xl mx-4" />}>
                    <NewAndNoteworthy
                      services={(homeContent?.noteworthy || []).sort((a, b) => (a.order || 0) - (b.order || 0)).map(item => ({
                        id: item.id || item._id,
                        title: item.title,
                        image: toAssetUrl(item.imageUrl),
                        slug: item.slug,
                        targetCategoryId: item.targetCategoryId
                      }))}
                      onServiceClick={handleServiceClick}
                    />
                  </Suspense>
                </motion.div>
              )}

              {/* Most Booked */}
              {homeContent?.isBookedVisible !== false && (
                <motion.div variants={itemVariants}>
                  <Suspense fallback={<div className="h-40 bg-gray-50 animate-pulse rounded-xl mx-4" />}>
                    <MostBookedServices
                      services={(homeContent?.booked || []).sort((a, b) => (a.order || 0) - (b.order || 0)).map(item => ({
                        id: item.id || item._id,
                        title: item.title,
                        rating: item.rating,
                        reviews: item.reviews,
                        price: item.price,
                        originalPrice: item.originalPrice,
                        discount: item.discount,
                        image: toAssetUrl(item.imageUrl),
                        targetCategoryId: item.targetCategoryId,
                        slug: item.slug
                      }))}
                      onServiceClick={handleServiceClick}
                      onAddClick={handleAddClick}
                    />
                  </Suspense>
                </motion.div>
              )}

              {/* Dynamic Banner 1 */}
              {homeContent?.isBannersVisible !== false && (
                <motion.div variants={itemVariants}>
                  <Suspense fallback={<div className="h-32 bg-gray-50 animate-pulse rounded-xl mx-4" />}>
                    <Banner
                      imageUrl={homeContent?.banners?.[0] ? toAssetUrl(homeContent.banners[0].imageUrl) : null}
                      onClick={() => {
                        const b = homeContent?.banners?.[0];
                        if (b?.slug) {
                          navigate(`/user/${b.slug}`);
                          return;
                        }
                        if (b?.targetCategoryId) {
                          const cat = categories.find(c => c.id === b.targetCategoryId);
                          if (cat) handleCategoryClick(cat);
                        }
                      }}
                    />
                  </Suspense>
                </motion.div>
              )}

              {/* Dynamic Sections */}
              {homeContent?.isCategorySectionsVisible !== false && (homeContent?.categorySections || []).sort((a, b) => (a.order || 0) - (b.order || 0)).map((section, sIdx) => (
                <motion.div key={section._id || sIdx} variants={itemVariants}>
                  <Suspense fallback={<div className="h-40 bg-gray-50 animate-pulse rounded-xl mx-4" />}>
                    <ServiceSectionWithRating
                      title={section.title}
                      subtitle={section.subtitle}
                      services={section.cards?.map((card, cIdx) => {
                        const processedImage = toAssetUrl(card.imageUrl);
                        return {
                          id: card._id || cIdx,
                          title: card.title,
                          rating: card.rating || "4.8",
                          reviews: card.reviews || "10k+",
                          price: card.price,
                          originalPrice: card.originalPrice,
                          discount: card.discount,
                          image: processedImage,
                          targetCategoryId: card.targetCategoryId,
                          slug: card.slug
                        };
                      }) || []}
                      onSeeAllClick={() => {
                        if (section.seeAllTargetCategoryId) {
                          const cat = categories.find(c => (c.id === section.seeAllTargetCategoryId || c._id === section.seeAllTargetCategoryId));
                          if (cat) handleCategoryClick(cat);
                        }
                      }}
                      onServiceClick={(service) => handleServiceClick(service)}
                      onAddClick={handleAddClick}
                    />
                  </Suspense>
                </motion.div>
              ))}

              {/* Dynamic Banner 2 */}
              {homeContent?.isBannersVisible !== false && (
                <motion.div variants={itemVariants}>
                  <Suspense fallback={<div className="h-32 bg-gray-50 animate-pulse rounded-xl mx-4" />}>
                    <Banner
                      imageUrl={homeContent?.banners?.[1] ? toAssetUrl(homeContent.banners[1].imageUrl) : null}
                      onClick={() => {
                        const b = homeContent?.banners?.[1];
                        if (b?.targetCategoryId) {
                          const cat = categories.find(c => (c.id === b.targetCategoryId || c._id === b.targetCategoryId));
                          if (cat) handleCategoryClick(cat);
                        }
                      }}
                    />
                  </Suspense>
                </motion.div>
              )}

              {/* Customer Reviews Section */}
              {homeContent?.isReviewsVisible !== false && (homeContent?.reviews || []).length > 0 && (
                <motion.section variants={itemVariants} className="px-5 max-w-lg lg:max-w-6xl mx-auto w-full">
                  <div className="flex items-center justify-between mb-5">
                    <div>
                      <h2 className="text-xl lg:text-2xl font-bold text-gray-900">What Our Customers Say</h2>
                      <p className="text-xs lg:text-sm text-gray-500 mt-1">Real reviews from verified bookings</p>
                    </div>
                  </div>
                  <div className="flex gap-4 overflow-x-auto pb-4 scrollbar-none snap-x snap-mandatory" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
                    {homeContent.reviews.map((r, idx) => (
                      <div
                        key={r.id || idx}
                        className="bg-white p-5 rounded-2xl border border-gray-100 shadow-sm hover:shadow-md transition-all duration-300 snap-start flex-shrink-0 w-[280px] lg:w-[320px] flex flex-col justify-between"
                      >
                        <div className="mb-4">
                          <div className="flex items-center gap-1 text-yellow-500 mb-3">
                            {Array.from({ length: 5 }).map((_, i) => (
                              <svg
                                key={i}
                                className={`w-4 h-4 ${i < Math.round(parseFloat(r.rating || 5)) ? 'fill-current' : 'text-gray-300'}`}
                                viewBox="0 0 20 20"
                              >
                                <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                              </svg>
                            ))}
                            <span className="text-xs font-bold text-gray-700 ml-1">{r.rating || "5.0"}</span>
                          </div>
                          <p className="text-sm text-gray-600 italic leading-relaxed">
                            "{r.description}"
                          </p>
                        </div>
                        <div className="flex items-center gap-3 mt-auto border-t border-gray-50 pt-3">
                          {r.imageUrl ? (
                            <img
                              src={toAssetUrl(r.imageUrl)}
                              alt={r.name}
                              className="w-10 h-10 rounded-full object-cover border border-gray-100"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-blue-500 to-blue-600 text-white flex items-center justify-center font-bold text-sm">
                              {r.name ? r.name.charAt(0).toUpperCase() : '?'}
                            </div>
                          )}
                          <div>
                            <h4 className="text-sm font-bold text-gray-900">{r.name}</h4>
                            <p className="text-[10px] text-gray-400 font-semibold tracking-wider uppercase">{r.subText || "Customer"}</p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </motion.section>
              )}

              {/* Frequently Asked Questions Section */}
              {homeContent?.isFaqsVisible !== false && (homeContent?.faqs || []).length > 0 && (
                <motion.section variants={itemVariants} className="px-5 max-w-lg lg:max-w-3xl mx-auto w-full">
                  <div className="text-center mb-6">
                    <h2 className="text-xl lg:text-2xl font-bold text-gray-900">Frequently Asked Questions</h2>
                    <p className="text-xs lg:text-sm text-gray-500 mt-1">Everything you need to know about our services</p>
                  </div>
                  <div className="space-y-3">
                    {homeContent.faqs.map((faq, idx) => (
                      <FaqItem key={faq.id || idx} faq={faq} />
                    ))}
                  </div>
                </motion.section>
              )}

              {/* Refer & Earn Section */}
              <motion.div variants={itemVariants}>
                <Suspense fallback={<div className="h-32 bg-gray-50 animate-pulse rounded-xl mx-4" />}>
                  <ReferEarnSection onReferClick={handleReferClick} />
                </Suspense>
              </motion.div>
            </>
          )}
        </main>
      </motion.div>

      {/* Active Booking Floating Card */}
      <ActiveBookingCard />

      {/* Bottom Navigation */}
      {!isAddressModalOpen && <BottomNav />}

      {/* Category Modal */}
      <CategoryModal
        isOpen={isCategoryModalOpen}
        onClose={() => {
          setIsCategoryModalOpen(false);
          setSelectedCategory(null);
        }}
        category={selectedCategory}
        location={address}
        cartCount={cartCount}
        currentCity={currentCity}
      />

      {/* Search Overlay */}
      <SearchOverlay
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        categories={categories}
        onCategoryClick={handleCategoryClick}
      />

      {/* Address Selection Modal */}
      <AddressSelectionModal
        isOpen={isAddressModalOpen}
        onClose={() => setIsAddressModalOpen(false)}
        houseNumber={houseNumber}
        onHouseNumberChange={setHouseNumber}
        onSave={handleAddressSave}
      />

      <DebugConsole />
    </div>
  );
};

export default Home;

