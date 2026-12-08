export const NO_IMAGE_PLACEHOLDER =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='800' height='600' viewBox='0 0 800 600'><rect width='100%' height='100%' fill='%23F1F5F9'/><text x='50%' y='50%' font-family='sans-serif' font-size='24' font-weight='bold' fill='%2394A3B8' dominant-baseline='middle' text-anchor='middle'>No Image Available</text></svg>";

const DEFAULT_TAGS = ['Elevation', 'Hall', 'Kitchen', 'Bedroom', 'Balcony', 'Bathroom'];

const VIDEO_URL_RE = /\.(mp4|webm|ogg|mov)(\?.*)?$/i;

export const isVideoMediaUrl = (url) => {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim().toLowerCase();
  return (
    trimmed.includes('youtube.com') ||
    trimmed.includes('youtu.be') ||
    VIDEO_URL_RE.test(trimmed)
  );
};

export const getImageTagLabel = (property, idx) => {
  const tagsObj =
    property?.propertyImages_tags ||
    property?.dynamicData?.propertyImages_tags ||
    property?.imageTags ||
    {};
  const explicit = tagsObj[idx] || tagsObj[String(idx)];
  if (explicit && typeof explicit === 'string' && explicit.trim()) {
    return explicit.trim();
  }
  return DEFAULT_TAGS[idx] || `Photo ${idx + 1}`;
};

/**
 * Extracts ordered, deduplicated gallery items ({ url, tag, sourceIndex })
 * from a handpicked/project property, keeping index alignment for primary images
 * and appending any separate floor-plan images not already present.
 */
export const extractHandpickedGalleryImages = (property) => {
  if (!property) return [];

  const rawList =
    Array.isArray(property.propertyImages) && property.propertyImages.length > 0
      ? property.propertyImages
      : property.coverImage
        ? [property.coverImage]
        : [];

  const items = [];
  const seenUrls = new Set();

  rawList.forEach((rawUrl, idx) => {
    if (typeof rawUrl !== 'string') return;
    const url = rawUrl.trim();
    if (!url || isVideoMediaUrl(url) || seenUrls.has(url)) return;
    seenUrls.add(url);
    items.push({
      url,
      tag: getImageTagLabel(property, idx),
      sourceIndex: idx,
    });
  });

  // Include floor plan images from dynamicData / unit repeaters if not already in propertyImages
  const dd = property.dynamicData || {};
  const floorPlanSources = [
    ...(Array.isArray(dd.floorPlans) ? dd.floorPlans : []),
    ...(Array.isArray(property.unitConfigurations) ? property.unitConfigurations : []),
    ...(Array.isArray(dd.unitConfigurations) ? dd.unitConfigurations : []),
    ...(Array.isArray(dd.villaConfigurations) ? dd.villaConfigurations : []),
    ...(Array.isArray(dd.plotConfigurations) ? dd.plotConfigurations : []),
    ...(Array.isArray(dd.commercialConfigurations) ? dd.commercialConfigurations : []),
  ];

  floorPlanSources.forEach((fp) => {
    const candidate = fp?.floorPlanImage || fp?.layoutImage || fp?.floorPlan || fp?.image;
    if (typeof candidate !== 'string') return;
    const url = candidate.trim();
    if (!url || isVideoMediaUrl(url) || seenUrls.has(url)) return;
    seenUrls.add(url);
    items.push({
      url,
      tag: 'Floor Plan',
      sourceIndex: items.length,
    });
  });

  return items;
};
