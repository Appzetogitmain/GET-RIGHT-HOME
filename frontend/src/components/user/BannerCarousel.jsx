import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import axios from 'axios';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { usePropertyNavigate } from '../../hooks/usePropertyNavigate';
import BannerArt from './BannerArt';

const API_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api';

let cachedBanners = null;

// Gives the banner its size; the numbers match BANNER_SIZES in bannerSizes.js.
// Phones: exactly the 1200x720 mobile shape, so that image is never cut.
// 768px and up: full width (up to 1920px) at the heights the banner always
// had, 320px from 1024px and 360px from 1280px, with tablets growing up to
// 320px. A 1920x360 desktop image fills all of these; narrower screens only
// trim its left and right edges, never more than its middle 1152px.
// Heights as they always were: 320px from 1024px wide, 360px from 1280px
// (tablets grow up to 320px), full width up to 1920px. A 1920x360 image fills
// it; narrower screens trim its left and right edges. Phones get the 1200x720
// shape for the mobile image.
const BannerBox = () => (
    <div className="mx-auto w-full max-w-[1920px] aspect-[1200/720] md:aspect-[1152/360] lg:aspect-auto lg:h-[380px] xl:h-[440px]" />
);

const BannerCarousel = () => {
    const [banners, setBanners] = useState(cachedBanners || []);
    const [currentIndex, setCurrentIndex] = useState(0);
    const [loading, setLoading] = useState(!cachedBanners);    const navigate = useNavigate();
    const { navigateToProperty } = usePropertyNavigate();

    useEffect(() => {
        if (cachedBanners && cachedBanners.length > 0) {
            setLoading(false);
            return;
        }

        const fetchBanners = async () => {
            try {
                const response = await axios.get(`${API_URL}/banners`);
                cachedBanners = response.data;
                setBanners(response.data);
            } catch (error) {
                console.error('Failed to fetch banners', error);
            } finally {
                setLoading(false);
            }
        };
        fetchBanners();
    }, []);

    useEffect(() => {
        if (banners.length <= 1) return;
        const interval = setInterval(() => {
            setCurrentIndex((prev) => (prev + 1) % banners.length);
        }, 5000);
        return () => clearInterval(interval);
    }, [banners.length]);

    const nextBanner = () => {
        setCurrentIndex((prev) => (prev + 1) % banners.length);
    };

    const prevBanner = () => {
        setCurrentIndex((prev) => (prev - 1 + banners.length) % banners.length);
    };

    const handleBannerClick = (banner) => {
        if (banner.linkedItem && (banner.linkedItem._id || banner.linkedItem.id)) {
            navigateToProperty(banner.linkedItem);
        } else if (banner.link) {
            if (banner.link.startsWith('http')) {
                window.open(banner.link, '_blank');
            } else {
                navigate(banner.link);
            }
        }
    };

    if (loading) {
        return (
            <div className="relative w-full overflow-hidden rounded-none bg-gray-200 animate-pulse">
                <BannerBox />
            </div>
        );
    }

    if (banners.length === 0) {
        return (
            <div className="relative w-full overflow-hidden rounded-none bg-gray-50">
                <BannerBox />
                <span className="absolute inset-0 flex items-center justify-center text-gray-400 text-sm font-medium">No banners available</span>
            </div>
        );
    }

    return (
        <div className="relative w-full overflow-hidden rounded-none group">
            <BannerBox />
            <AnimatePresence mode="wait">
                <motion.div
                    key={currentIndex}
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    transition={{ duration: 0.6, ease: "easeInOut" }}
                    className={`absolute inset-0 w-full h-full ${banners[currentIndex]?.link || banners[currentIndex]?.linkedItem ? 'cursor-pointer' : ''}`}
                    onClick={() => handleBannerClick(banners[currentIndex])}
                >
                    <BannerArt
                        src={banners[currentIndex].imageUrl}
                        mobileSrc={banners[currentIndex].mobileImageUrl}
                        alt={banners[currentIndex].title}
                    />
                </motion.div>
            </AnimatePresence>

            {/* Navigation Dots — higher up below lg, where the floating search
                box covers the bottom 22px of the banner */}
            {banners.length > 1 && (
                <div className="absolute bottom-8 lg:bottom-4 left-1/2 -translate-x-1/2 flex gap-2 z-10">
                    {banners.map((_, idx) => (
                        <button
                            key={idx}
                            onClick={() => setCurrentIndex(idx)}
                            className={`h-1.5 rounded-full transition-all duration-300 ${idx === currentIndex ? 'w-6 bg-white' : 'w-1.5 bg-white/40'
                                }`}
                        />
                    ))}
                </div>
            )}

            {/* Arrow Buttons (Desktop Only) */}
            {banners.length > 1 && (
                <div className="hidden group-hover:flex items-center justify-between absolute inset-x-4 top-1/2 -translate-y-1/2 pointer-events-none">
                    <button
                        onClick={prevBanner}
                        className="w-10 h-10 rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center text-white hover:bg-white hover:text-black transition-all pointer-events-auto shadow-lg"
                    >
                        <ChevronLeft size={24} />
                    </button>
                    <button
                        onClick={nextBanner}
                        className="w-10 h-10 rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center text-white hover:bg-white hover:text-black transition-all pointer-events-auto shadow-lg"
                    >
                        <ChevronRight size={24} />
                    </button>
                </div>
            )}
        </div>
    );
};

export default BannerCarousel;
