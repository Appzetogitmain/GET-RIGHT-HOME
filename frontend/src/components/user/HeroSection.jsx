import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Search, Menu, Clock } from 'lucide-react';
import * as LucideIcons from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import MobileMenu from '../../components/ui/MobileMenu';
import { useNavigate } from 'react-router-dom';
import BannerCarousel from './BannerCarousel';
import toast from 'react-hot-toast';
import DesktopSearchFilterBar from './DesktopSearchFilterBar';
import MobileSearchOverlay from './MobileSearchOverlay';
import { api } from '../../services/apiService';
import { getPreferredCity, setPreferredCity, onPreferredCityChange } from '../../utils/locationPreference';
import { addRecentSearch, getRecentSearches } from '../../utils/recentActivity';
import { parseSearchText } from '../../utils/parseSearchText';


const HeroSection = ({ theme, selectedType, onSearch, hideGetStarted = false }) => {
    const accentColor = theme?.accent || '#10B981';
    const textClass = theme?.text || 'text-emerald-600';
    const bgLightClass = theme?.bgLight || 'bg-emerald-500/10';
    const navigate = useNavigate();
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const [placeholderIndex, setPlaceholderIndex] = useState(0);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedCity, setSelectedCity] = useState(getPreferredCity());
    const [selectedDistrict, setSelectedDistrict] = useState(null);
    const [detectingLocation, setDetectingLocation] = useState(false);
    const searchInputRef = useRef(null);
    const [searchOpen, setSearchOpen] = useState(false);   // full-screen mobile search
    // Track the Y position where the search box sits to trigger sticky correctly
    const searchBoxRef = useRef(null);

    const [recentSearches, setRecentSearches] = useState([]);
    const [liveSuggestions, setLiveSuggestions] = useState([]);

    useEffect(() => {
        const loadRecents = () => {
            setRecentSearches(getRecentSearches());
        };
        loadRecents();
        window.addEventListener('focus', loadRecents);
        window.addEventListener('storage', loadRecents);
        return () => {
            window.removeEventListener('focus', loadRecents);
            window.removeEventListener('storage', loadRecents);
        };
    }, [searchOpen]);

    // Fetch dynamic live property suggestions from MongoDB for the selected city
    useEffect(() => {
        let cancel = false;
        api.get('/properties/suggestions', { params: { city: selectedCity, limit: 6 } })
            .then((res) => {
                if (!cancel && res.data?.suggestions) {
                    setLiveSuggestions(res.data.suggestions);
                }
            })
            .catch(() => {});
        return () => { cancel = true; };
    }, [selectedCity]);

    const placeholders = useMemo(() => {
        if (recentSearches.length > 0) {
            return recentSearches.slice(0, 5).map((r) => `"${r.label}"`);
        }
        if (liveSuggestions.length > 0) {
            return liveSuggestions.slice(0, 5).map((s) => `"${s.label}"`);
        }
        const city = selectedCity || 'your city';
        return [
            `"Properties in ${city}"`,
            `"Apartments in ${city}"`,
            `"Plots in ${city}"`,
            `"Commercial spaces in ${city}"`
        ];
    }, [recentSearches, liveSuggestions, selectedCity]);

    // Placeholder Rotation
    useEffect(() => {
        const interval = setInterval(() => {
            setPlaceholderIndex((prev) => (prev + 1) % placeholders.length);
        }, 3000);
        return () => clearInterval(interval);
    }, [placeholders.length]);

    // The city pill shows "Bengaluru" by default — actually filter the page
    // to Bengaluru from the first render too, instead of leaving it
    // unfiltered until the user explicitly opens the dropdown. Without this
    // the pill and the property list disagreed on what was "selected".
    useEffect(() => {
        if (onSearch) {
            onSearch(selectedCity);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Desktop's own city picker was removed (the top nav is the single
    // source of truth now) — stay in sync when it's changed from there.
    useEffect(() => {
        return onPreferredCityChange((city) => {
            if (!city || city === selectedCity) return;
            setSelectedCity(city);
            setSelectedDistrict(null);
            if (onSearch) onSearch(city);
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedCity]);


    const handleSearch = () => {
        const queryParams = new URLSearchParams();
        if (selectedType?.label) queryParams.set('categoryTab', selectedType.label);
        queryParams.set('propertyCategory', 'Residential');
        if (searchQuery.trim()) {
            queryParams.set('search', searchQuery.trim());
        } else if (selectedCity) {
            queryParams.set('areas', selectedCity);
        }
        const url = `/search?${queryParams.toString()}`;
        const label = searchQuery.trim() || (selectedType?.label
            ? `${selectedType.label} in ${selectedCity || 'your city'}`
            : `Search in ${selectedCity || 'your city'}`);
        addRecentSearch({ label, url });
        navigate(url);
    };

    const displayChips = useMemo(() => {
        const chips = [];
        const seen = new Set();

        // 1. Show user's actual recent searches first
        recentSearches.forEach((r) => {
            const label = (r.label || '').trim();
            if (!label) return;
            const key = label.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                chips.push({
                    isRecent: true,
                    label,
                    url: r.url,
                    raw: r
                });
            }
        });

        // 2. Add real live inventory suggestions from MongoDB for the selected city
        liveSuggestions.forEach((s) => {
            const label = (s.label || '').trim();
            if (!label) return;
            const key = label.toLowerCase();
            if (!seen.has(key)) {
                seen.add(key);
                chips.push({
                    isRecent: false,
                    label,
                    url: s.url
                });
            }
        });

        // Fallback only if no recent searches and live suggestions are loading
        if (chips.length === 0) {
            const city = selectedCity || 'Indore';
            return [
                { isRecent: false, label: `Apartments in ${city}`, url: `/search?areas=${encodeURIComponent(city)}&subType=Apartment` },
                { isRecent: false, label: `Commercial in ${city}`, url: `/search?areas=${encodeURIComponent(city)}&propertyCategory=Commercial` },
                { isRecent: false, label: `Plots in ${city}`, url: `/search?areas=${encodeURIComponent(city)}&propertyType=Plot+/+Land` }
            ];
        }

        return chips.slice(0, 6);
    }, [recentSearches, liveSuggestions, selectedCity]);

    const handleKeywordClick = (keyword) => {
        const parsed = parseSearchText(keyword);
        const queryParams = new URLSearchParams();
        if (parsed.transactionType) queryParams.set('transactionType', parsed.transactionType);
        if (parsed.places.length) queryParams.set('areas', parsed.places.join(','));
        if (parsed.subTypes.length) queryParams.set('subType', parsed.subTypes.join(','));
        if (parsed.bhks.length) queryParams.set('bhkType', parsed.bhks.join(','));
        const url = `/search?${queryParams.toString()}`;
        addRecentSearch({ label: keyword, url });
        navigate(url);
    };

    const handleChipClick = (chip) => {
        if (chip.isRecent && chip.url) {
            addRecentSearch(chip.raw || { label: chip.label, url: chip.url });
            navigate(chip.url);
        } else {
            handleKeywordClick(chip.keyword || chip.label);
        }
    };

    const handleCitySelect =({ city, district }) => {
        setSelectedCity(city);
        setSelectedDistrict(district);
        if (city) setPreferredCity(city); // persists across pages — read by TopNavbar

        // If the page gave us an onSearch handler, filter the sections on
        // this page in place instead of navigating away — that's what lets
        // "Bengaluru" vs "Mumbai" actually change what's shown below.
        if (onSearch) {
            onSearch(city);
            const section = document.getElementById('admin-properties-section');
            if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
            const combined = [district || city].filter(Boolean).join(' ');
            navigate(`/search?search=${encodeURIComponent(combined)}`);
        }
    };

    // `silent` is the automatic run on page open: no "detecting" toast and no
    // error toasts if the user declines the permission prompt or it fails.
    const handleLiveLocationDetect = async (options) => {
        const silent = options?.silent === true;
        if (!navigator.geolocation) {
            if (!silent) toast.error("Geolocation is not supported by your browser");
            return;
        }
        if (detectingLocation) return; // a detection is already running
        setDetectingLocation(true);
        const toastId = silent ? null : toast.loading("Detecting your live location...", { id: 'detect-location' });
        try {
            const position = await new Promise((res, rej) =>
                navigator.geolocation.getCurrentPosition(res, rej, { timeout: 6000 })
            );
            const { latitude, longitude } = position.coords;

            const geoRes = await fetch(
                `https://nominatim.openstreetmap.org/reverse?lat=${latitude}&lon=${longitude}&format=json`
            );
            const geoData = await geoRes.json();

            const detectedCity = geoData.address?.city
                || geoData.address?.town
                || geoData.address?.village
                || geoData.address?.state_district
                || '';

            const state = geoData.address?.state || '';

            if (toastId) toast.dismiss(toastId);

            // Listings now exist across many cities (Indore, Pune, Bhopal,
            // Noida, ...), not just Bengaluru — see admin-cities. Detecting a
            // city outside Bengaluru used to refuse to set it and show a
            // "coming soon" message instead, hiding real inventory from
            // anyone not physically in Bengaluru. Accept whatever was
            // detected; only fall back to Bengaluru when nothing usable
            // came back from the reverse-geocode.
            const cityToSet = detectedCity || state;

            if (cityToSet) {
                setSelectedCity(cityToSet);
                setSelectedDistrict(null);
                setPreferredCity(cityToSet);
                if (onSearch) {
                    onSearch(cityToSet);
                    const section = document.getElementById('admin-properties-section');
                    if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
                toast.success(`Location set to ${cityToSet}!`);
            } else if (!silent) {
                toast.error("Couldn't determine your city. Please select it manually.");
            }
        } catch (err) {
            console.error("Geolocation error:", err);
            if (toastId) toast.dismiss(toastId);
            if (!silent) toast.error("Failed to detect live location. Please select your city manually.");
        } finally {
            setDetectingLocation(false);
        }
    };

    // Detect the live location automatically when the home page opens, so the
    // user doesn't have to tap the pin. Only when they haven't already chosen
    // or detected a city (that choice is stored), and only once per session so
    // a declined permission prompt isn't repeated on every visit.
    useEffect(() => {
        let alreadyChosen = false;
        let alreadyTried = false;
        try {
            alreadyChosen = !!localStorage.getItem('grh_selected_city');
            alreadyTried = !!sessionStorage.getItem('grh-autodetect-tried');
        } catch { /* storage blocked: fall through and try once */ }
        if (alreadyChosen || alreadyTried) return;
        try { sessionStorage.setItem('grh-autodetect-tried', '1'); } catch { /* ignore */ }
        handleLiveLocationDetect({ silent: true });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return (
        // pt-12 below lg: the white MobileTopNav is fixed at the top there (48px)
        // and the page has no padding for it, so it used to hide the top 48px
        // of the banner. Start the banner under it instead.
        <motion.section className="relative w-full pt-12 lg:pt-1 pb-2 flex flex-col bg-transparent">



            {/* ─── Banner Carousel ─── */}
            <div className="relative w-full">
                <BannerCarousel />

                {/* ─── DESKTOP SEARCH + FILTER BAR (overlaps banner bottom) ─── */}
                {/* Location is set from the top nav pill now (single source,
                    no duplicate picker down here) — this bar just reads it. */}
                <div className="hidden lg:flex absolute -bottom-[172px] left-0 right-0 z-40 justify-center">
                    <DesktopSearchFilterBar theme={theme} selectedType={selectedType} selectedCity={selectedCity} />
                </div>

                {/* ─── FLOATING SEARCH BOX (overlaps banner bottom, mobile/tablet only) ─── */}
                {/* This is the ref element — its position triggers sticky */}
                <div
                    ref={searchBoxRef}
                    className="lg:hidden absolute -bottom-6 left-1/2 -translate-x-1/2 w-[92%] md:w-[78%] z-40"
                >
                    {/* Search bar */}
                    <div className="w-full bg-white rounded-2xl border border-gray-200 shadow-lg px-3 py-2.5 flex items-center gap-2">
                        <Search size={19} strokeWidth={2} className="text-gray-400 shrink-0" />

                        {/* Animated placeholder / real input */}
                        <div className="flex-1 relative h-6 overflow-hidden cursor-text">
                            <input
                                ref={searchInputRef}
                                type="text"
                                value={searchQuery}
                                readOnly
                                onFocus={(e) => { e.target.blur(); setSearchOpen(true); }}
                                onClick={() => setSearchOpen(true)}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && setSearchOpen(true)}
                                className="absolute inset-0 w-full text-[14px] text-gray-800 outline-none bg-transparent z-10"
                                style={{ caretColor: accentColor }}
                            />
                            {/* Animated placeholder — hidden when typing */}
                            {!searchQuery && (
                                <AnimatePresence mode="popLayout">
                                    <motion.span
                                        key={placeholderIndex}
                                        initial={{ y: 18, opacity: 0 }}
                                        animate={{ y: 0, opacity: 1 }}
                                        exit={{ y: -18, opacity: 0 }}
                                        transition={{ duration: 0.35, ease: 'easeOut' }}
                                        className="absolute inset-0 flex items-center text-gray-400 text-[14px] font-normal pointer-events-none select-none truncate"
                                    >
                                        {placeholders[placeholderIndex]}
                                    </motion.span>
                                </AnimatePresence>
                            )}
                        </div>

                        <LucideIcons.MapPin
                            size={19}
                            className={`text-gray-400 shrink-0 cursor-pointer hover:text-blue-600 transition-colors ${detectingLocation ? 'animate-bounce text-blue-500' : ''}`}
                            onClick={handleLiveLocationDetect}
                            title="Detect live location"
                        />
                        <button
                            type="button"
                            onClick={() => setSearchOpen(true)}
                            className="px-3 py-1 rounded-lg text-white font-semibold text-xs transition-transform active:scale-95 shrink-0"
                            style={{ backgroundColor: accentColor }}
                        >
                            Search
                        </button>
                    </div>
                </div>
            </div>

            {/* Spacer — accounts for the floating search box height */}
            {/* On mobile only the bottom 24px of the search box sits below the banner, so 48px leaves a ~24px gap above the title. */}
            <div className="h-[34px] lg:h-[188px]" />

            {/* ─── Quick keyword / Recent search chips (mobile/tablet) ─── */}
            <div className="lg:hidden flex items-center gap-2 overflow-x-auto px-4 pt-1 pb-1 scrollbar-none [&::-webkit-scrollbar]:hidden">
                {displayChips.map((chip, idx) => (
                    <button
                        key={`${chip.label}-${idx}`}
                        type="button"
                        onClick={() => handleChipClick(chip)}
                        className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-[12px] font-medium text-gray-700 shadow-sm active:scale-95 transition-transform"
                    >
                        {chip.isRecent && <Clock size={12} className="text-gray-400 shrink-0" />}
                        <span className="truncate max-w-[200px]">{chip.label}</span>
                    </button>
                ))}
            </div>


            {/* ─── Hero Title & Subtitle ─── */}
            {!hideGetStarted && (
                <div className="text-left text-[#0B1A3A] mt-2 px-4">
                    <motion.div
                        key={selectedType?.label}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.3 }}
                    >
                        <h1 className="text-[22px] md:text-3xl font-bold tracking-tight mb-0.5">Get started with</h1>
                        <p className="text-[13px] md:text-base text-gray-500 font-normal">Explore real estate options in top cities</p>
                    </motion.div>
                </div>
            )}

            <MobileSearchOverlay open={searchOpen} onClose={() => setSearchOpen(false)} />
            <MobileMenu isOpen={isMenuOpen} onClose={() => setIsMenuOpen(false)} />
        </motion.section>
    );
};

export default HeroSection;
