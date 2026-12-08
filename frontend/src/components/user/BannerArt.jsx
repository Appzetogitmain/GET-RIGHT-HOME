import React, { useEffect, useRef, useState } from 'react';
import { BANNER_MOBILE_MEDIA } from './bannerSizes';

// Draws a banner image inside a positioned box that already has its size.
// When the image is at least as wide (in shape) as the box, it fills the box
// and only its left and right edges get trimmed: that is how one 1920x360
// desktop banner fits every laptop width. When it is taller than the box (a
// phone-shaped image on a laptop, say), it shows in full instead, so no text
// or button is cut off, with a blurred copy of itself filling the sides.
// `mobileSrc`, when set, replaces `src` on phones.
const BannerArt = ({ src, mobileSrc, alt = '' }) => {
    const frameRef = useRef(null);
    const [frameRatio, setFrameRatio] = useState(null);
    const [imageRatio, setImageRatio] = useState(null);

    useEffect(() => {
        const frame = frameRef.current;
        if (!frame) return undefined;
        const observer = new ResizeObserver(([entry]) => {
            const { width, height } = entry.contentRect;
            if (width > 0 && height > 0) setFrameRatio(width / height);
        });
        observer.observe(frame);
        return () => observer.disconnect();
    }, []);

    // Fill until both shapes are known: right for a correctly made banner.
    // The 5% slack lets a nearly right image fill, trimming a sliver top and bottom.
    // Always fill the width: a taller image gets its top and bottom trimmed
    // (use Adjust in the admin to choose which part stays).
    const fill = true;
    const mobileSource = mobileSrc ? <source media={BANNER_MOBILE_MEDIA} srcSet={mobileSrc} /> : null;

    return (
        <div className="absolute inset-0 overflow-hidden">
            {/* Shows only beside the image: when it is shown in full, and on
                screens wider than 1920px. */}
            <picture>
                {mobileSource}
                <img
                    src={src}
                    alt=""
                    aria-hidden="true"
                    className="absolute inset-0 h-full w-full scale-110 object-cover blur-2xl"
                />
            </picture>
            {/* Capped at 1920px, the width banners are made at, so screens
                wider than that don't stretch it. */}
            <div ref={frameRef} className="relative mx-auto h-full max-w-[1920px]">
                <picture>
                    {mobileSource}
                    <img
                        src={src}
                        alt={alt}
                        onLoad={(e) => setImageRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
                        className={`absolute inset-0 h-full w-full ${fill ? 'object-cover' : 'object-contain'}`}
                    />
                </picture>
            </div>
        </div>
    );
};

export default BannerArt;
