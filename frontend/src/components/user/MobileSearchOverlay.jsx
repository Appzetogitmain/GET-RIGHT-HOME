import React, { useEffect, useRef, useState } from 'react';
import { getPreferredCity } from '../../utils/locationPreference';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { X, Search, Crosshair, Plus, Loader2, Building2, Clock, ChevronDown, Check, MapPin, ChevronRight } from 'lucide-react';
import { api } from '../../services/apiService';
import { addRecentSearch, getRecentSearches, removeRecentSearch, clearRecentSearches } from '../../utils/recentActivity';
import { parseSearchText } from '../../utils/parseSearchText';

/**
 * Full-screen property search for mobile, laid out like a property portal:
 *   tabs (Buy / Rent / PG / Commercial / Plots) -> place chips + "Add more" ->
 *   filter pills (Property Types, Budget, Bedroom, Construction Status, Posted By)
 *   with the chosen filter opening right below -> Search / Cancel.
 * Everything ends up as URL params on /search, the same ones the results page reads.
 */

const BRAND = '#005B9F';
const ACCENT = '#F97316';

const TABS = [
  { key: 'buy', label: 'Buy', params: { tab: 'buy', transactionType: 'sell' } },
  { key: 'rent', label: 'Rent', params: { tab: 'rent', transactionType: 'rent' } },
  { key: 'pg', label: 'PG', params: { tab: 'pg', transactionType: 'pg', propertyCategory: 'pg' } },
  { key: 'commercial', label: 'Commercial', params: { tab: 'commercial', propertyCategory: 'Commercial' } },
  { key: 'plots', label: 'Plots/Land', params: { tab: 'plots', transactionType: 'sell', propertyType: 'Plot / Land', subType: 'Plot / Land' } }
];

// What the suggestion endpoints need to keep results inside one tab: a listing
// posted under Rent is only ever suggested on Rent, Commercial on Commercial, etc.
const tabQuery = (key) => {
  const t = TABS.find((x) => x.key === key) || TABS[0];
  return { tab: t.key, transactionType: t.params.transactionType, propertyCategory: t.params.propertyCategory };
};

const TYPES = {
  buy: ['Apartment', 'Independent House / Villa', 'Builder Floor', '1 RK / Studio Apartment', 'Serviced Apartment', 'Farmhouse', 'Other'],
  rent: ['Apartment', 'Independent House / Villa', 'Builder Floor', '1 RK / Studio Apartment', 'Serviced Apartment', 'Farmhouse', 'Other'],
  pg: ['Apartment', 'Independent House / Villa', 'Builder Floor', '1 RK / Studio Apartment', 'Serviced Apartment', 'Hostel'],
  commercial: ['Office', 'Retail', 'Industry', 'Storage', 'Hospitality', 'Plot / Land', 'Other'],
  plots: ['Residential Plot', 'Commercial Land', 'Agricultural / Farm Land', 'Industrial Plot']
};

const BHKS = [['1 RK/1 BHK', '1BHK'], ['2 BHK', '2BHK'], ['3 BHK', '3BHK'], ['4 BHK', '4BHK'], ['4+ BHK', '4+BHK']];
const STATUS = [['Ready to move', 'Ready to move'], ['Under construction', 'Under construction'], ['New launch', 'Pre Launch']];
const POSTED_BY = ['Owner', 'Broker', 'Builder'];

// Budget steps in rupees (null = no upper limit).
const BUY_STEPS = [0, 500000, 1000000, 2000000, 3000000, 4000000, 5000000, 6000000, 7500000, 10000000, 15000000, 20000000, 30000000, 50000000, 100000000, null];
const RENT_STEPS = [0, 5000, 10000, 15000, 20000, 30000, 40000, 50000, 75000, 100000, 200000, null];

const money = (v) => {
  if (v === null) return 'Any';
  if (v >= 10000000) return `${+(v / 10000000).toFixed(2)} Cr`;
  if (v >= 100000) return `${+(v / 100000).toFixed(2)} Lac`;
  if (v >= 1000) return `${+(v / 1000).toFixed(1)}K`;
  return `${v}`;
};

const tabFromParams = (p) => {
  const t = (p.get('transactionType') || '').toLowerCase();
  if (p.get('propertyCategory') === 'Commercial') return 'commercial';
  if (t === 'rent') return 'rent';
  if (t === 'pg') return 'pg';
  if ((p.get('subType') || '').toLowerCase().includes('plot')) return 'plots';
  return 'buy';
};

const Pill = ({ label, count, open, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={`flex shrink-0 items-center gap-1 rounded-full border px-3.5 py-1.5 text-[13px] font-semibold transition ${open || count ? 'text-white' : 'border-gray-300 bg-white text-gray-700'}`}
    style={open || count ? { backgroundColor: BRAND, borderColor: BRAND } : undefined}
  >
    {label}{count ? ` (${count})` : ''}
    <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
  </button>
);

const Choice = ({ on, children, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={`flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-[13px] font-medium transition ${on ? 'font-semibold' : 'border-gray-300 text-gray-700'}`}
    style={on ? { borderColor: BRAND, color: BRAND, backgroundColor: `${BRAND}12` } : undefined}
  >
    {on ? <Check size={13} /> : <Plus size={13} className="text-gray-400" />} {children}
  </button>
);

const MobileSearchOverlay = ({ open, onClose, initialParams = '' }) => {
  const navigate = useNavigate();
  const inputRef = useRef(null);

  const [tab, setTab] = useState('buy');
  const [places, setPlaces] = useState([]);              // chips
  const [text, setText] = useState('');
  const [suggestions, setSuggestions] = useState([]);   // listings
  const [sugPlaces, setSugPlaces] = useState([]);       // localities / cities
  const [otherTabs, setOtherTabs] = useState([]);       // [{ tab, count }] when this tab has nothing
  const [sugLoading, setSugLoading] = useState(false);
  const [types, setTypes] = useState([]);
  const [bhks, setBhks] = useState([]);
  const [status, setStatus] = useState([]);
  const [postedBy, setPostedBy] = useState([]);
  const [range, setRange] = useState([0, null]);         // [minIndex, maxIndex] into steps
  const [panel, setPanel] = useState('');                // which filter is open
  const [locating, setLocating] = useState(false);
  const freeTyped = useRef(new Set());                   // lower-case chips the user typed by hand

  const steps = tab === 'rent' || tab === 'pg' ? RENT_STEPS : BUY_STEPS;
  const lastIdx = steps.length - 1;
  const [lo, hi] = [range[0], range[1] === null ? lastIdx : Math.min(range[1], lastIdx)];
  const budgetOn = lo > 0 || hi < lastIdx;
  const [recentSearches, setRecentSearches] = useState([]);

  useEffect(() => {
    if (open) {
      setRecentSearches(getRecentSearches());
    }
  }, [open]);

  // Fill the sheet from the page we came from, so "edit search" starts where the user is.
  useEffect(() => {
    if (!open) return;
    const p = new URLSearchParams(initialParams);
    setTab(tabFromParams(p));
    setPlaces((p.get('areas') || p.get('search') || '').split(',').map((s) => s.trim()).filter(Boolean));
    setTypes((p.get('subType') || '').split(',').map((s) => s.trim()).filter(Boolean));
    setBhks((p.get('bhkType') || '').split(',').map((s) => s.trim()).filter(Boolean));
    setStatus((p.get('availability') || '').split(',').map((s) => s.trim()).filter(Boolean));
    setPostedBy((p.get('postedBy') || '').split(',').map((s) => s.trim()).filter(Boolean));
    const t = tabFromParams(p);
    const st = t === 'rent' || t === 'pg' ? RENT_STEPS : BUY_STEPS;
    const minP = Number(p.get('minPrice')) || 0;
    const maxP = Number(p.get('maxPrice')) || 0;
    const mi = Math.max(0, st.findIndex((v) => v !== null && v >= minP));
    const ma = maxP ? st.findIndex((v) => v !== null && v >= maxP) : -1;
    setRange([minP ? mi : 0, ma >= 0 ? ma : null]);
    setText(''); setSuggestions([]); setSugPlaces([]); setOtherTabs([]); setPanel('');
  }, [open, initialParams]);

  // Suggestions while typing, from uploaded listings only (approved + live, in the
  // current tab): projects that open directly, plus localities / cities that have
  // listings. If this tab has nothing, which other tabs do.
  useEffect(() => {
    const q = text.trim();
    if (!open || q.length < 1) { setSuggestions([]); setSugPlaces([]); setOtherTabs([]); setSugLoading(false); return undefined; }
    setSugLoading(true);
    let live = true;
    const timer = setTimeout(async () => {
      const preferredCity = getPreferredCity();
      const data = await api.get('/properties/listing-suggestions', { params: { q, limit: 12, city: preferredCity || undefined, ...tabQuery(tab) } })
        .then((res) => res.data || {})
        .catch(() => ({}));
      if (!live) return;
      setSuggestions(data.suggestions || []);
      setSugPlaces(data.places || []);
      setOtherTabs(data.otherTabs || []);
      setSugLoading(false);
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [text, open, tab]);

  // Lock the page behind the sheet.
  useEffect(() => {
    if (!open) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (window.lenis) window.lenis.stop();
    return () => { document.body.style.overflow = prev; if (window.lenis) window.lenis.start(); };
  }, [open]);

  // Hardware back closes the sheet instead of leaving the page.
  const poppedRef = useRef(false);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  useEffect(() => {
    if (!open) return undefined;
    poppedRef.current = false;
    window.history.pushState({ grhSearchOverlay: true }, '');
    const onPop = () => { poppedRef.current = true; onCloseRef.current?.(); };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (!poppedRef.current) window.history.back();
    };
  }, [open]);

  if (!open) return null;

  const toggle = (list, setList, v) => setList(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  // typed = the user wrote it themselves (Enter), so "2 bhk pg" may hide filters in it.
  // Listing names picked from suggestions are kept verbatim: parsing would cut "PG",
  // "Villa", "Plot"... out of a name like "Sunshine Executive PG & Co-living".
  const addPlace = (name, typed = false) => {
    const n = String(name || '').trim();
    if (!n) return;
    if (typed) freeTyped.current.add(n.toLowerCase());
    setPlaces((p) => (p.some((x) => x.toLowerCase() === n.toLowerCase()) ? p : [...p, n]));
    setText(''); setSuggestions([]); setSugPlaces([]); setOtherTabs([]);
    inputRef.current?.focus();
  };

  const useMyLocation = () => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        try {
          const res = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${coords.latitude}&lon=${coords.longitude}&format=json`);
          const data = await res.json();
          const city = data.address?.city || data.address?.town || data.address?.village || data.address?.state_district || '';
          if (city) addPlace(city);
        } finally { setLocating(false); }
      },
      () => setLocating(false),
      { timeout: 8000 }
    );
  };

  const typeList = TYPES[tab];
  const showBhk = ['buy', 'rent', 'pg'].includes(tab);
  const showStatus = ['buy', 'commercial', 'plots'].includes(tab) && tab !== 'plots';
  const countFor = { types: types.length, bhk: bhks.length, status: status.length, posted: postedBy.length };
  const filterCount = types.length + bhks.length + status.length + postedBy.length + (budgetOn ? 1 : 0);

  // `picked`: a locality / city tapped in the suggestions. It replaces the typed
  // text (which was only the query that found it), but a BHK typed alongside it
  // ("2bhk vijay" → Vijay Nagar) is kept as a filter.
  const buildSearchData = (picked) => {
    const tabObj = TABS.find((t) => t.key === tab) || TABS[0];
    const base = { ...tabObj.params };
    const typed = picked ? '' : text.trim();
    let rawPlaces = typed && !places.some((p) => p.toLowerCase() === typed.toLowerCase()) ? [...places, typed] : places;
    if (picked && !rawPlaces.some((p) => p.toLowerCase() === picked.toLowerCase())) rawPlaces = [...rawPlaces, picked];
    const isFreeText = (p) => p === typed || freeTyped.current.has(p.toLowerCase());

    // "2 bhk", "rent", "farmhouse" typed by hand are filters, not locations.
    const allPlaces = [];
    const parsedBhks = picked && showBhk ? [...parseSearchText(text).bhks] : [];
    const parsedTypes = [];
    rawPlaces.forEach((p) => {
      const parsed = isFreeText(p) ? parseSearchText(p) : { places: [p], bhks: [], subTypes: [] };
      parsed.places.forEach((n) => { if (!allPlaces.some((x) => x.toLowerCase() === n.toLowerCase())) allPlaces.push(n); });
      parsed.bhks.forEach((b) => { if (!parsedBhks.includes(b)) parsedBhks.push(b); });
      parsed.subTypes.forEach((s) => { if (!parsedTypes.includes(s)) parsedTypes.push(s); });
      if (parsed.transactionType) base.transactionType = parsed.transactionType;
    });
    const params = new URLSearchParams(base);
    if (allPlaces.length) params.set('areas', allPlaces.join(','));
    const baseTypes = tab === 'plots' && types.length === 0 ? ['Plot / Land'] : types;
    const chosenTypes = [...new Set([...baseTypes, ...parsedTypes])];
    if (chosenTypes.length) params.set('subType', chosenTypes.join(','));
    const allBhks = [...new Set([...(showBhk ? bhks : []), ...parsedBhks])];
    if (allBhks.length) params.set('bhkType', allBhks.join(','));
    if (showStatus && status.length) params.set('availability', status.join(','));
    if (postedBy.length) params.set('postedBy', postedBy.join(','));
    const min = steps[lo];
    const max = steps[hi];
    if (min) params.set('minPrice', String(min));
    if (max) params.set('maxPrice', String(max));

    const bhkText = allBhks.map((b) => b.replace(/BHK/i, ' BHK')).join(', ');
    const label = allPlaces.length
      ? `${tabObj.label} in ${allPlaces.join(', ')}`
      : (bhkText ? `${bhkText} Properties` : `${tabObj.label} Properties`);

    const subParts = [];
    if (allBhks.length) subParts.push(allBhks.map((b) => b.replace(/BHK/i, ' BHK')).join(', '));
    if (min || max) {
      if (min && max) subParts.push(`₹${money(min)} - ₹${money(max)}`);
      else if (max) subParts.push(`Under ₹${money(max)}`);
      else if (min) subParts.push(`₹${money(min)}+`);
    }
    if (chosenTypes.length) {
      subParts.push(chosenTypes.slice(0, 2).join(', ') + (chosenTypes.length > 2 ? ` +${chosenTypes.length - 2}` : ''));
    }
    if (showStatus && status.length) subParts.push(status.join(', '));
    if (postedBy.length) subParts.push(postedBy.join(', '));
    const subLabel = subParts.length ? subParts.join(' • ') : 'All Property Types • Any Budget';

    const url = `/search?${params.toString()}`;
    const id = `${tab}-${allPlaces.join('-')}-${allBhks.join('-')}-${chosenTypes.join('-')}-${min || 0}-${max || 0}`.toLowerCase().replace(/[^a-z0-9-]/g, '_');

    return {
      id,
      tab,
      places: allPlaces,
      city: allPlaces[0] || '',
      label,
      subLabel,
      filters: {
        types: chosenTypes,
        bhks: allBhks,
        status: showStatus ? status : [],
        postedBy,
        budget: [min || 0, max || null]
      },
      url,
      timestamp: Date.now()
    };
  };

  // Called with a place name from a locality / city row, or with the click event
  // from the Search button.
  const search = (picked) => {
    const data = buildSearchData(typeof picked === 'string' ? picked : undefined);
    addRecentSearch(data);
    poppedRef.current = true;
    onClose?.();
    navigate(data.url, { replace: true });
  };

  // A project / listing picked from the suggestions opens its own page — no
  // chip-then-Search detour. Saved to recents so it's one tap next time too.
  const openProperty = (s) => {
    const url = `/property/${s.slug || s.id}`;
    addRecentSearch({
      id: `property-${s.id}`,
      tab,
      label: s.name,
      subLabel: [s.type, s.where].filter(Boolean).join(' • '),
      url
    });
    poppedRef.current = true;
    onClose?.();
    navigate(url, { replace: true });
  };

  const switchTab = (key) => { setTab(key); setTypes([]); setBhks([]); setStatus([]); setRange([0, null]); };

  const openRecent = (r) => {
    addRecentSearch(r);
    poppedRef.current = true;
    onClose?.();
    navigate(r.url, { replace: true });
  };

  const handleRemoveRecent = (e, r) => {
    e.stopPropagation();
    const updated = removeRecentSearch(r.id || r.label || r.url);
    setRecentSearches(updated);
  };

  const handleClearAllRecent = (e) => {
    e.stopPropagation();
    clearRecentSearches();
    setRecentSearches([]);
  };

  const clearFilters = () => { setTypes([]); setBhks([]); setStatus([]); setPostedBy([]); setRange([0, null]); };

  return createPortal(
    <div
      data-lenis-prevent="true"
      className="fixed inset-0 z-[400] flex flex-col h-[100dvh] max-h-[100dvh] bg-gray-50 lg:hidden overflow-hidden"
      style={{ touchAction: 'pan-y' }}
    >
      <style>{`
        .dual-range{-webkit-appearance:none;appearance:none;background:transparent;pointer-events:none;position:absolute;left:0;right:0;width:100%;height:28px;margin:0}
        .dual-range::-webkit-slider-thumb{-webkit-appearance:none;pointer-events:auto;height:22px;width:22px;border-radius:50%;background:#fff;border:2px solid ${BRAND};box-shadow:0 1px 4px rgba(0,0,0,.25);cursor:pointer}
        .dual-range::-moz-range-thumb{pointer-events:auto;height:18px;width:18px;border-radius:50%;background:#fff;border:2px solid ${BRAND};cursor:pointer}
      `}</style>

      {/* Header: tabs + close */}
      <div className="shrink-0 px-4 pt-3" style={{ backgroundColor: BRAND }}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[15px] font-bold text-white">Search properties</p>
          <button type="button" onClick={onClose} aria-label="Close search" className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white active:scale-95">
            <X size={17} />
          </button>
        </div>
        <div className="-mx-4 mt-2 flex overflow-x-auto px-4 no-scrollbar">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => switchTab(t.key)}
              className={`relative shrink-0 px-4 py-3 text-[14px] font-semibold ${tab === t.key ? 'text-white' : 'text-white/70'}`}
            >
              {t.label}
              {tab === t.key && <span className="absolute inset-x-3 bottom-0 h-[3px] rounded-t-full bg-white" />}
            </button>
          ))}
        </div>
      </div>

      <div
        data-lenis-prevent="true"
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain pb-8 touch-pan-y"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        {/* Search card: chips + input */}
        <div className="relative z-20 -mt-0 bg-white px-4 pb-3 pt-3 shadow-sm">
          <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) addPlace(text, true); }}>
            <div className="flex items-center gap-2 rounded-xl border border-gray-300 bg-white px-3 py-2 focus-within:border-[#005B9F]">
              <Search size={16} className="shrink-0 text-gray-400" />
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                {places.map((p) => (
                  <span key={p} className="flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] font-semibold" style={{ borderColor: `${BRAND}55`, color: BRAND, backgroundColor: `${BRAND}0F` }}>
                    {p}
                    <button type="button" onClick={() => setPlaces(places.filter((x) => x !== p))} aria-label={`Remove ${p}`}><X size={12} /></button>
                  </span>
                ))}
                <input
                  ref={inputRef}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={places.length ? 'Add more' : 'Enter Locality / Project / City'}
                  className="min-w-[110px] flex-1 bg-transparent py-1 text-[14px] text-gray-800 outline-none placeholder:text-gray-400"
                />
              </div>
              <button type="button" onClick={useMyLocation} aria-label="Use my location" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full" style={{ color: BRAND, backgroundColor: `${BRAND}12` }}>
                {locating ? <Loader2 size={16} className="animate-spin" /> : <Crosshair size={16} />}
              </button>
            </div>
          </form>

          {/* Suggestions */}
          {text.trim() && (
            <ul
              data-lenis-prevent="true"
              className="absolute inset-x-4 top-full z-30 mt-1 max-h-[55vh] overflow-y-auto overscroll-contain rounded-xl border border-gray-200 bg-white shadow-xl touch-pan-y"
              style={{ WebkitOverflowScrolling: 'touch' }}
            >
              {/* "3 bhk", "villa", "2 bhk flat" are filters, not listing names — the name
                  suggestions below can't find them, so offer to search them directly. */}
              {(() => {
                const parsed = parseSearchText(text);
                if (!parsed.bhks.length && !parsed.subTypes.length) return null;
                const what = [...parsed.bhks.map((b) => b.replace(/BHK/i, ' BHK')), ...parsed.subTypes].join(', ');
                return (
                  <li className="border-b border-gray-50">
                    <button
                      type="button"
                      onClick={() => addPlace(text, true)}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-gray-50"
                    >
                      <Search size={15} className="shrink-0" style={{ color: BRAND }} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold text-gray-800">Search "{text.trim()}"</span>
                        <span className="block truncate text-[11px] text-gray-400">{what}{parsed.places.length ? ` in ${parsed.places[0]}` : ''}</span>
                      </span>
                    </button>
                  </li>
                );
              })()}
              {(() => {
                const projects = suggestions.filter((s) => s.matchedOn !== 'place');
                const tabLabel = (key) => (TABS.find((x) => x.key === key) || TABS[0]).label;
                const parsedTyped = parseSearchText(text);
                const nothing = projects.length === 0 && sugPlaces.length === 0;
                const header = (label) => (
                  <li className="bg-gray-50 px-4 pb-1 pt-2.5 text-[11px] font-semibold text-gray-500">{label}</li>
                );
                return (
                  <>
                    {sugLoading && nothing && (
                      <li className="flex items-center gap-2 px-4 py-3 text-[13px] text-gray-400"><Loader2 size={14} className="animate-spin" /> Searching…</li>
                    )}

                    {!sugLoading && nothing && !parsedTyped.bhks.length && !parsedTyped.subTypes.length && (
                      <li className="px-4 py-3 text-center text-[13px] text-gray-500">
                        No {tabLabel(tab)} listings found for "{text.trim()}"
                      </li>
                    )}

                    {/* Same text has listings under another tab: one tap to switch. */}
                    {!sugLoading && nothing && otherTabs.map((o) => (
                      <li key={o.tab} className="border-b border-gray-50">
                        <button
                          type="button"
                          onClick={() => switchTab(o.tab)}
                          className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-gray-50"
                        >
                          <Search size={15} className="shrink-0" style={{ color: BRAND }} />
                          <span className="min-w-0 flex-1 text-[13px] font-semibold text-gray-800">
                            Found {o.count}{o.count >= 99 ? '+' : ''} in {tabLabel(o.tab)}
                          </span>
                          <ChevronRight size={15} className="shrink-0 text-gray-400" />
                        </button>
                      </li>
                    ))}

                    {/* Projects / listings named like the text: open the property directly. */}
                    {projects.length > 0 && header('Projects & Properties')}
                    {projects.map((s) => (
                      <li key={s.id} className="border-b border-gray-50 last:border-0">
                        <button
                          type="button"
                          onClick={() => openProperty(s)}
                          className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-gray-50"
                        >
                          <Building2 size={15} className="shrink-0 text-gray-400" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-semibold text-gray-800">{s.name}</span>
                            <span className="block truncate text-[11px] text-gray-400">{[s.type, s.where].filter(Boolean).join(' • ')}</span>
                          </span>
                          <ChevronRight size={15} className="shrink-0 text-gray-300" />
                        </button>
                      </li>
                    ))}

                    {/* Localities / cities: open the results list for that place, with
                        the filters already chosen in the sheet (and any typed BHK). */}
                    {sugPlaces.length > 0 && header('Localities & Cities')}
                    {sugPlaces.map((pl) => (
                      <li key={`${pl.kind}-${pl.name}-${pl.city}`} className="flex items-center border-b border-gray-50 pr-4 last:border-0">
                        <button
                          type="button"
                          onClick={() => search(pl.name)}
                          className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 pr-2 text-left active:bg-gray-50"
                        >
                          <MapPin size={15} className="shrink-0 text-gray-400" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-semibold text-gray-800">
                              {pl.kind === 'locality' && pl.city ? `${pl.name}, ${pl.city}` : pl.name}
                            </span>
                            <span className="block truncate text-[11px] text-gray-400">
                              {pl.kind === 'city' ? 'City' : 'Locality'} • {pl.count} {pl.count === 1 ? 'property' : 'properties'}
                            </span>
                          </span>
                        </button>
                        {/* "+" keeps the sheet open to combine several places / add filters first. */}
                        <button
                          type="button"
                          onClick={() => {
                            // "2bhk vijay" → add Vijay Nagar: keep the typed 2 BHK as a filter.
                            const typedBhks = showBhk ? parseSearchText(text).bhks : [];
                            if (typedBhks.length) setBhks((prev) => [...new Set([...prev, ...typedBhks])]);
                            addPlace(pl.name);
                          }}
                          aria-label={`Add ${pl.name} to search`}
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-gray-200 text-gray-500 active:scale-95"
                        >
                          <Plus size={14} />
                        </button>
                      </li>
                    ))}
                  </>
                );
              })()}
            </ul>
          )}

        </div>

        {/* 99acres-Style Recent Searches Section */}
        {!text.trim() && recentSearches.length > 0 && (
          <div className="mt-2.5 bg-white px-4 py-3.5 shadow-sm">
            <div className="mb-2.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-50 text-[#005B9F]">
                  <Clock size={13} className="text-[#005B9F]" />
                </div>
                <span className="text-[13px] font-semibold tracking-tight text-gray-800">
                  Recent Searches
                  <span className="ml-1.5 text-[11px] font-normal text-gray-400">({recentSearches.length})</span>
                </span>
              </div>
              <button
                type="button"
                onClick={handleClearAllRecent}
                className="text-[12px] font-semibold text-[#005B9F] hover:text-red-600 transition-colors"
              >
                Clear all
              </button>
            </div>

            <div className="divide-y divide-gray-100">
              {recentSearches.map((r, i) => (
                <div
                  key={r.id || `${r.label}-${i}`}
                  onClick={() => openRecent(r)}
                  role="button"
                  tabIndex={0}
                  className="group flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1 cursor-pointer active:bg-gray-50/80 -mx-1 px-1 rounded-lg transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-[#005B9F] group-hover:bg-[#005B9F] group-hover:text-white transition-colors">
                      <Clock size={16} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13.5px] font-medium text-gray-800 group-hover:text-[#005B9F] transition-colors">
                          {r.label}
                        </span>
                        {r.tab && (
                          <span className="shrink-0 rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-gray-500">
                            {r.tab}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-[11.5px] font-medium text-gray-500">
                        {r.subLabel || 'All Property Types • Any Budget'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 pl-1">
                    <button
                      type="button"
                      onClick={(e) => handleRemoveRecent(e, r)}
                      aria-label={`Remove search ${r.label}`}
                      className="flex h-7 w-7 items-center justify-center rounded-full text-gray-400 hover:bg-gray-100 hover:text-gray-600 active:scale-90 transition-colors"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Filters */}
        <div className="mt-3 bg-white px-4 py-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-[12px] font-semibold uppercase tracking-wide text-gray-400">Filters</p>
            {filterCount > 0 && <button type="button" onClick={clearFilters} className="text-[12px] font-semibold" style={{ color: BRAND }}>Clear all filters</button>}
          </div>
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 no-scrollbar">
            <Pill label="Property Types" count={countFor.types} open={panel === 'types'} onClick={() => setPanel(panel === 'types' ? '' : 'types')} />
            <Pill label="Budget" count={budgetOn ? 1 : 0} open={panel === 'budget'} onClick={() => setPanel(panel === 'budget' ? '' : 'budget')} />
            {showBhk && <Pill label="Bedroom" count={countFor.bhk} open={panel === 'bhk'} onClick={() => setPanel(panel === 'bhk' ? '' : 'bhk')} />}
            {showStatus && <Pill label="Construction Status" count={countFor.status} open={panel === 'status'} onClick={() => setPanel(panel === 'status' ? '' : 'status')} />}
            <Pill label="Posted By" count={countFor.posted} open={panel === 'posted'} onClick={() => setPanel(panel === 'posted' ? '' : 'posted')} />
          </div>

          {panel === 'types' && (
            <div className="mt-3">
              <p className="mb-2 text-[13px] font-semibold text-gray-700">Property type</p>
              <div className="flex flex-wrap gap-2">{typeList.map((t) => <Choice key={t} on={types.includes(t)} onClick={() => toggle(types, setTypes, t)}>{t}</Choice>)}</div>
            </div>
          )}

          {panel === 'budget' && (
            <div className="mt-3">
              <p className="text-[13px] font-semibold text-gray-700">Select price range{tab === 'rent' || tab === 'pg' ? ' (per month)' : ''}</p>
              <p className="mb-3 mt-0.5 text-[12px] text-gray-500">₹{money(steps[lo])} - {steps[hi] === null ? `${money(steps[hi - 1])}+` : `₹${money(steps[hi])}`}</p>
              <div className="relative mx-2 h-7">
                <div className="absolute left-0 right-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-gray-200" />
                <div className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full" style={{ left: `${(lo / lastIdx) * 100}%`, right: `${100 - (hi / lastIdx) * 100}%`, backgroundColor: BRAND }} />
                <input type="range" className="dual-range" min={0} max={lastIdx} step={1} value={lo} onChange={(e) => setRange([Math.min(Number(e.target.value), hi - 1), range[1]])} />
                <input type="range" className="dual-range" min={0} max={lastIdx} step={1} value={hi} onChange={(e) => { const v = Math.max(Number(e.target.value), lo + 1); setRange([range[0], v >= lastIdx ? null : v]); }} />
              </div>
              <div className="mt-1 flex justify-between text-[11px] text-gray-400"><span>₹0</span><span>{money(steps[lastIdx - 1])}+</span></div>
            </div>
          )}

          {panel === 'bhk' && showBhk && (
            <div className="mt-3">
              <p className="mb-2 text-[13px] font-semibold text-gray-700">Number of bedrooms</p>
              <div className="flex flex-wrap gap-2">{BHKS.map(([label, val]) => <Choice key={val} on={bhks.includes(val)} onClick={() => toggle(bhks, setBhks, val)}>{label}</Choice>)}</div>
            </div>
          )}

          {panel === 'status' && showStatus && (
            <div className="mt-3">
              <p className="mb-2 text-[13px] font-semibold text-gray-700">Construction status</p>
              <div className="flex flex-wrap gap-2">{STATUS.map(([label, val]) => <Choice key={val} on={status.includes(val)} onClick={() => toggle(status, setStatus, val)}>{label}</Choice>)}</div>
            </div>
          )}

          {panel === 'posted' && (
            <div className="mt-3">
              <p className="mb-2 text-[13px] font-semibold text-gray-700">Posted by</p>
              <div className="flex flex-wrap gap-2">{POSTED_BY.map((p) => <Choice key={p} on={postedBy.includes(p)} onClick={() => toggle(postedBy, setPostedBy, p)}>{p}</Choice>)}</div>
            </div>
          )}
        </div>
      </div>

      {/* Search / Cancel */}
      <div className="shrink-0 flex items-center gap-3 border-t border-gray-200 bg-white px-4 py-3 pb-[max(0.85rem,env(safe-area-inset-bottom))] z-30 shadow-[0_-4px_16px_rgba(0,0,0,0.06)]">
        <button type="button" onClick={onClose} className="px-3 py-3 text-[14px] font-semibold" style={{ color: BRAND }}>Cancel</button>
        <button type="button" onClick={search} className="flex-1 rounded-xl py-3.5 text-[15px] font-bold text-white shadow-lg active:scale-[0.99]" style={{ backgroundColor: ACCENT }}>
          Search{filterCount > 0 ? ` (${filterCount} filter${filterCount > 1 ? 's' : ''})` : ''}
        </button>
      </div>
    </div>,
    document.body
  );
};

export default MobileSearchOverlay;
