import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, LayoutGrid, Loader2, MessageCircle, Phone } from 'lucide-react';
import toast from 'react-hot-toast';
import { propertyService } from '../../services/apiService';
import { useLeadCapture } from '../../hooks/useLeadCapture';
import { goBackOrHome } from '../../utils/navigation';
import { extractHandpickedGalleryImages, NO_IMAGE_PLACEHOLDER } from '../../utils/handpickedGallery';

const formatWhatsAppPhone = (raw) => {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.length === 10 ? `91${digits}` : digits;
};

const StackedListIcon = ({ active }) => (
  <svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    className={active ? 'text-orange-600' : 'text-slate-600'}
  >
    <rect x="4" y="4" width="16" height="6.5" rx="1.5" fill="currentColor" />
    <rect x="4" y="13.5" width="16" height="6.5" rx="1.5" fill="currentColor" />
  </svg>
);

const HandpickedGalleryPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { captureLeadAndExecute } = useLeadCapture();

  const initialProperty = location.state?.property || null;
  const initialIndex = typeof location.state?.initialIndex === 'number' ? location.state.initialIndex : 0;
  const hasMatchingInitial = Boolean(
    initialProperty && (initialProperty._id === id || initialProperty.slug === id)
  );

  const [fetchedProperty, setFetchedProperty] = useState(null);
  const property = fetchedProperty || (hasMatchingInitial ? initialProperty : null);
  const [loading, setLoading] = useState(!hasMatchingInitial);
  const [activeCategory, setActiveCategory] = useState('All');
  const [viewMode, setViewMode] = useState('list'); // 'list' | 'grid'
  const [revealedNumber, setRevealedNumber] = useState(null);
  const [revealLoading, setRevealLoading] = useState(false);

  const itemRefs = useRef({});
  const hasScrolledInitial = useRef(false);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [id]);

  useEffect(() => {
    if (hasMatchingInitial) return;

    let isMounted = true;
    const fetchProperty = async () => {
      try {
        setLoading(true);
        const res = await propertyService.getDetails(id);
        if (!isMounted) return;
        if (res?.property) {
          setFetchedProperty(res.property);
        } else {
          toast.error('Property not found');
          goBackOrHome(navigate);
        }
      } catch (err) {
        if (isMounted) {
          console.error('Failed to load gallery property:', err);
          toast.error('Failed to load gallery');
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchProperty();
    return () => {
      isMounted = false;
    };
  }, [id, hasMatchingInitial, navigate]);

  const galleryItems = useMemo(() => extractHandpickedGalleryImages(property), [property]);

  const categories = useMemo(() => {
    const unique = [];
    galleryItems.forEach((item) => {
      if (item.tag && !unique.includes(item.tag)) {
        unique.push(item.tag);
      }
    });
    return ['All', ...unique];
  }, [galleryItems]);

  const filteredItems = useMemo(() => {
    if (activeCategory === 'All') return galleryItems;
    return galleryItems.filter((item) => item.tag === activeCategory);
  }, [galleryItems, activeCategory]);

  // Scroll to the tapped image on initial entry if user clicked a slide > 0
  useEffect(() => {
    if (loading || hasScrolledInitial.current || !galleryItems.length) return;
    hasScrolledInitial.current = true;
    if (initialIndex > 0) {
      const targetItem = galleryItems.find((item) => item.sourceIndex === initialIndex) || galleryItems[initialIndex];
      const targetEl = targetItem ? itemRefs.current[targetItem.url] : null;
      if (targetEl) {
        requestAnimationFrame(() => {
          const y = targetEl.getBoundingClientRect().top + window.scrollY - 120;
          window.scrollTo({ top: Math.max(0, y), behavior: 'auto' });
        });
      }
    }
  }, [loading, galleryItems, initialIndex]);

  const handleCategoryChange = (cat) => {
    setActiveCategory(cat);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleGridItemClick = (item) => {
    setViewMode('list');
    requestAnimationFrame(() => {
      setTimeout(() => {
        const el = itemRefs.current[item.url];
        if (el) {
          const y = el.getBoundingClientRect().top + window.scrollY - 120;
          window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
        }
      }, 40);
    });
  };

  const executeContactAction = (phone, actionType) => {
    const cleanPhone = String(phone || '').trim();
    if (!cleanPhone || cleanPhone === 'Contact Unavailable') {
      toast.error('Contact number unavailable');
      return;
    }
    if (actionType === 'call') {
      window.location.href = `tel:${cleanPhone}`;
    } else if (actionType === 'whatsapp') {
      const waPhone = formatWhatsAppPhone(cleanPhone);
      if (!waPhone) {
        toast.error('WhatsApp number unavailable');
        return;
      }
      const propTitle = property?.propertyName || property?.name || 'this project';
      const msg = encodeURIComponent(`Hi, I am interested in "${propTitle}" listed on Get Right Home.`);
      window.open(`https://wa.me/${waPhone}?text=${msg}`, '_blank', 'noopener,noreferrer');
    } else {
      toast.success('Contact revealed successfully!');
    }
  };

  const handleRevealAndAct = async (actionType = 'view_number') => {
    if (revealedNumber && /\d/.test(revealedNumber)) {
      executeContactAction(revealedNumber, actionType);
      return;
    }

    const targetId = property?._id || id;
    captureLeadAndExecute({
      targetId,
      targetType: 'property',
      actionType,
      sourceContext: 'detail_gallery_page',
      propertyData: property,
      onExecute: async () => {
        try {
          setRevealLoading(true);
          const res = await propertyService.revealContact(targetId);
          const phone = res?.contactNumber || property?.contactNumber || '';
          if (phone) {
            setRevealedNumber(phone);
            executeContactAction(phone, actionType);
          } else {
            toast.error('Contact number unavailable');
          }
        } catch (err) {
          const fallback = property?.contactNumber;
          if (fallback) {
            setRevealedNumber(fallback);
            executeContactAction(fallback, actionType);
          } else {
            toast.error(err?.response?.data?.message || 'Failed to reveal contact');
          }
        } finally {
          setRevealLoading(false);
        }
      },
    });
  };

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      const basePath = location.pathname.startsWith('/project/') ? '/project' : '/handpicked';
      navigate(`${basePath}/${id}`, { replace: true });
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center gap-3 text-slate-500">
        <Loader2 className="w-7 h-7 animate-spin text-orange-600" />
        <p className="text-sm font-medium">Loading gallery...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white text-slate-900 pb-28">
      {/* Top Sticky Header */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-100">
        <div className="max-w-4xl mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={handleBack}
              aria-label="Go back"
              className="p-2 -ml-1 rounded-full text-slate-800 hover:bg-slate-100 active:scale-95 transition-all shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">Gallery</h1>
              {property?.propertyName && (
                <p className="text-[11px] text-slate-500 font-medium truncate">
                  {property.propertyName}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label="Vertical list view"
              className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
                viewMode === 'list' ? 'bg-orange-50' : 'hover:bg-slate-100'
              }`}
            >
              <StackedListIcon active={viewMode === 'list'} />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="Grid view"
              className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
                viewMode === 'grid' ? 'bg-orange-50 text-orange-600' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <LayoutGrid className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Category Filter Tabs */}
        {categories.length > 1 && (
          <div className="max-w-4xl mx-auto px-4 border-t border-slate-100 flex items-center gap-6 overflow-x-auto hide-scrollbar">
            {categories.map((cat) => {
              const isActive = activeCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => handleCategoryChange(cat)}
                  className={`relative py-3 text-sm whitespace-nowrap transition-colors shrink-0 ${
                    isActive ? 'text-slate-900 font-bold' : 'text-slate-500 font-medium hover:text-slate-800'
                  }`}
                >
                  {cat}
                  {isActive && (
                    <span className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-orange-600 rounded-full" />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </header>

      {/* Gallery Body */}
      <main className="max-w-3xl mx-auto px-3 sm:px-5 pt-4">
        {filteredItems.length === 0 ? (
          <div className="py-16 text-center space-y-3">
            <img
              src={NO_IMAGE_PLACEHOLDER}
              alt="No photos"
              className="w-48 h-36 mx-auto rounded-xl object-contain opacity-75"
            />
            <p className="text-sm font-medium text-slate-500">No images available in this category.</p>
          </div>
        ) : viewMode === 'list' ? (
          /* Vertical One-by-One Full-Size Scrolling View */
          <div className="flex flex-col gap-6">
            {filteredItems.map((item, idx) => (
              <div
                key={`${item.url}-${idx}`}
                ref={(el) => {
                  if (el) itemRefs.current[item.url] = el;
                }}
                className="w-full"
              >
                <div className="w-full rounded-xl overflow-hidden bg-slate-50 border border-slate-200/80 shadow-xs">
                  <img
                    src={item.url}
                    alt={`${property?.propertyName || 'Property'} - ${item.tag}`}
                    loading={idx < 3 ? 'eager' : 'lazy'}
                    decoding="async"
                    className="w-full h-auto block object-contain"
                  />
                </div>
                <div className="mt-2 px-1 flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-800">{item.tag}</p>
                  <span className="text-xs font-medium text-slate-400">
                    {idx + 1} / {filteredItems.length}
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          /* Grid View */
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {filteredItems.map((item, idx) => (
              <button
                key={`${item.url}-${idx}`}
                type="button"
                onClick={() => handleGridItemClick(item)}
                className="text-left group focus:outline-none"
              >
                <div className="w-full aspect-4/3 rounded-xl overflow-hidden bg-slate-100 border border-slate-200/80">
                  <img
                    src={item.url}
                    alt={`${property?.propertyName || 'Property'} - ${item.tag}`}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                </div>
                <p className="mt-1.5 px-0.5 text-xs font-semibold text-slate-700 truncate">{item.tag}</p>
              </button>
            ))}
          </div>
        )}
      </main>

      {/* Fixed Bottom Action Bar */}
      <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 px-3 py-3 pb-safe z-40 shadow-[0_-8px_20px_rgba(0,0,0,0.06)]">
        <div className="max-w-3xl mx-auto flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => handleRevealAndAct('whatsapp')}
            disabled={revealLoading}
            className="flex-1 flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-full border border-slate-300 bg-white text-slate-800 font-bold text-xs sm:text-sm hover:bg-slate-50 active:scale-[0.98] transition-all disabled:opacity-60"
          >
            <MessageCircle className="w-4 h-4 text-emerald-600 fill-emerald-50" />
            <span>WhatsApp</span>
          </button>

          <button
            type="button"
            onClick={() => handleRevealAndAct(revealedNumber ? 'call' : 'view_number')}
            disabled={revealLoading}
            className="flex-[1.35] flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-full bg-orange-600 hover:bg-orange-700 text-white font-bold text-xs sm:text-sm shadow-sm active:scale-[0.98] transition-all disabled:opacity-60"
          >
            <span>{revealLoading ? 'Loading...' : revealedNumber ? revealedNumber : 'View Number'}</span>
          </button>

          <button
            type="button"
            onClick={() => handleRevealAndAct('call')}
            disabled={revealLoading}
            aria-label="Call seller"
            className="w-10 h-10 rounded-full bg-orange-600 hover:bg-orange-700 text-white flex items-center justify-center shadow-sm shrink-0 active:scale-95 transition-all disabled:opacity-60"
          >
            <Phone className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};

export default HandpickedGalleryPage;
