// Home page banner sizes, shared by BannerCarousel (the box it draws) and the
// admin Banners page (upload hints, previews and guides). If you change them,
// change the box classes in BannerCarousel to match.
export const BANNER_SIZES = {
    // 768px wide and up: tablets, laptops, monitors. The box keeps the heights
    // the banner always had (320px from 1024px, 360px from 1280px; tablets grow
    // up to 320px) at full width, up to 1920px. A 1920x360 image fills it at
    // every width: narrower screens trim its left and right edges, but the
    // middle `safeWidth` px always shows. On tablets the search bar overlaps
    // the bottom `keepClearBottom` px.
    desktop: { width: 1920, height: 360, safeWidth: 1152, keepClearBottom: 40 },
    // Below 768px: phones. The box keeps exactly this shape, so nothing is
    // trimmed. The floating search bar covers the bottom `keepClearBottom` px.
    mobile: { width: 1200, height: 720, keepClearBottom: 90 },
};

// Where phones end. Matches Tailwind's `md:` breakpoint (48rem = 768px).
export const BANNER_MOBILE_MEDIA = '(max-width: 47.99rem)';
