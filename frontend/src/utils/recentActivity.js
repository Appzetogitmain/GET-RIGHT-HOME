// "Recent searches" and "recently viewed properties" — tracked entirely
// client-side in localStorage so it works for guests too (matches how
// sites like 99acres show recent activity before you've ever logged in).
// Logged-in users get this for free on this device; syncing it server-side
// per account is a separate, later step if that's ever needed.

import { extractBhks, normalizeBhkValue } from './bhkQuery';
import { SEARCH_TAB_LABEL, isCombinedTab, toSheetTab } from './searchTabs';

const SEARCH_KEY = 'grh_recent_searches';
const VIEW_KEY = 'grh_recently_viewed';
const MAX_SEARCHES = 6;
const MAX_VIEWED = 8;

export const formatMoneyValue = (v) => {
  if (v === null || v === undefined) return 'Any';
  const num = Number(v);
  if (isNaN(num)) return `${v}`;
  if (num >= 10000000) return `${+(num / 10000000).toFixed(2)} Cr`;
  if (num >= 100000) return `${+(num / 100000).toFixed(2)} Lac`;
  if (num >= 1000) return `${+(num / 1000).toFixed(1)}K`;
  return `${num}`;
};

const readList = (key) => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

const writeList = (key, list) => {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // ignore (private browsing / storage full)
  }
};

// Searches saved when Buy, Plots, Rent and PG were separate tabs reopen in the
// combined tab. Only searches made in the search sheet (their url carries the
// tab); a desktop "Rent" search keeps showing rent only.
const upgradeToCombinedTab = (entry) => {
  const combined = toSheetTab(entry?.tab);
  if (!entry?.url || combined === entry.tab) return entry;
  if (entry.url.startsWith('/property/')) return { ...entry, tab: combined };
  const [path, query = ''] = entry.url.split('?');
  const params = new URLSearchParams(query);
  const deal = { buy: 'sell', plots: 'sell', rent: 'rent', pg: 'pg' }[entry.tab];
  if (params.get('tab') !== entry.tab || params.get('transactionType') !== deal) return entry;

  params.set('tab', combined);
  if (combined === 'rent-pg') {
    params.set('transactionType', 'rent,pg');
    params.delete('propertyCategory');
  }
  const oldPrefix = `${SEARCH_TAB_LABEL[entry.tab]} `;
  const label = entry.label?.startsWith(oldPrefix)
    ? `${SEARCH_TAB_LABEL[combined]} ${entry.label.slice(oldPrefix.length)}`
    : entry.label;
  return { ...entry, tab: combined, url: `${path}?${params.toString()}`, label };
};

/**
 * Normalizes any search entry (rich or legacy) into the 99acres-style schema:
 * {
 *   id: string,
 *   tab: 'buy-plots' | 'rent-pg' | 'commercial' (sheet) or 'buy' | 'rent' | 'pg' | 'plots' (desktop),
 *   places: string[],
 *   city: string,
 *   label: string,
 *   subLabel: string,
 *   filters: { types, bhks, status, postedBy, budget },
 *   url: string,
 *   timestamp: number
 * }
 */
export const normalizeSearchEntry = (rawEntry) => {
  if (!rawEntry) return null;
  const entry = upgradeToCombinedTab(rawEntry);
  const url = entry.url || '';
  const timestamp = entry.timestamp || entry.at || Date.now();

  // A property opened straight from the search suggestions: its name is the label
  // as-is ("Sarthak Villa - 2 & 3 BHK" must not be re-parsed as a BHK filter), and
  // it is one entry per property, never merged with a filter search.
  if (url.startsWith('/property/')) {
    return {
      id: entry.id || url,
      key: url,
      tab: entry.tab || 'buy',
      places: [],
      city: entry.city || '',
      label: entry.label || 'Property',
      subLabel: entry.subLabel || '',
      filters: { types: [], bhks: [], status: [], postedBy: [], budget: [0, null] },
      url,
      timestamp,
      at: timestamp
    };
  }
  let tab = entry.tab || 'buy';
  let places = Array.isArray(entry.places) ? [...entry.places] : [];
  let types = entry.filters?.types ? [...entry.filters.types] : [];
  let bhks = entry.filters?.bhks ? [...entry.filters.bhks] : [];
  let status = entry.filters?.status ? [...entry.filters.status] : [];
  let postedBy = entry.filters?.postedBy ? [...entry.filters.postedBy] : [];
  let budget = Array.isArray(entry.filters?.budget) ? [...entry.filters.budget] : [0, null];

  // If url has query params and fields are missing, extract from url
  if (url && (places.length === 0 || !entry.tab)) {
    try {
      const qIndex = url.indexOf('?');
      if (qIndex !== -1) {
        const params = new URLSearchParams(url.slice(qIndex));
        if (!entry.tab) {
          const t = (params.get('transactionType') || '').toLowerCase();
          if (isCombinedTab(params.get('tab'))) tab = params.get('tab');
          else if (params.get('propertyCategory') === 'Commercial') tab = 'commercial';
          else if (t === 'rent') tab = 'rent';
          else if (t === 'pg') tab = 'pg';
          else if ((params.get('subType') || '').toLowerCase().includes('plot')) tab = 'plots';
          else tab = 'buy';
        }
        if (places.length === 0) {
          const raw = params.get('areas') || params.get('search') || '';
          if (raw) places = raw.split(',').map((s) => s.trim()).filter(Boolean);
        }
        if (types.length === 0 && (params.get('subType') || params.get('propertyType'))) {
          types = (params.get('subType') || params.get('propertyType')).split(',').map((s) => s.trim()).filter(Boolean);
        }
        if (bhks.length === 0 && params.get('bhkType')) {
          bhks = params.get('bhkType').split(',').map((s) => s.trim()).filter(Boolean);
        }
        if (status.length === 0 && params.get('availability')) {
          status = params.get('availability').split(',').map((s) => s.trim()).filter(Boolean);
        }
        if (postedBy.length === 0 && params.get('postedBy')) {
          postedBy = params.get('postedBy').split(',').map((s) => s.trim()).filter(Boolean);
        }
        const minP = Number(params.get('minPrice')) || 0;
        const maxP = Number(params.get('maxPrice')) || null;
        if (minP || maxP) {
          budget = [minP, maxP];
        }
      }
    } catch {
      // ignore
    }
  }

  // "2 bhk", "2BHK" and "2" are one configuration. Older entries also saved a
  // typed "2bhkk" as a place — move those into the BHK list so the entry reads
  // right and dedupes against the same search made today.
  const cleanPlaces = [];
  places.forEach((p) => {
    const { bhks: found, rest } = extractBhks(p);
    if (found.length && !rest) found.forEach((b) => bhks.push(b));
    else cleanPlaces.push(p);
  });
  const placesChanged = cleanPlaces.length !== places.length;
  places = cleanPlaces;
  bhks = [...new Set(bhks.map((b) => normalizeBhkValue(b) || b))];

  const tabTitle = SEARCH_TAB_LABEL[tab] || 'Buy';
  const bhkText = bhks.map((b) => b.replace(/BHK/i, ' BHK')).join(', ');
  const defaultLabel = places.length
    ? `${tabTitle} in ${places.join(', ')}`
    : (bhkText ? `${bhkText} Properties` : `${tabTitle} Properties`);
  // A saved generic label ("Buy Properties") or one built around a stray BHK
  // place is replaced by the clearer default.
  let label = entry.label && !placesChanged && !(bhkText && /^[\w/]+ Properties$/.test(entry.label))
    ? entry.label
    : defaultLabel;
  // A label that is the raw typed text ("2bhkk in bengaluru") is stored with the
  // BHK spelled properly ("2 BHK in bengaluru").
  const inLabel = extractBhks(label);
  if (inLabel.bhks.length) {
    label = [inLabel.bhks.map((b) => b.replace(/BHK/i, ' BHK')).join(', '), inLabel.rest].filter(Boolean).join(' ');
  }
  const city = entry.city || places[0] || '';

  let subLabel = placesChanged ? '' : entry.subLabel;
  if (!subLabel) {
    const parts = [];
    if (bhks.length) parts.push(bhks.map((b) => b.replace(/BHK/i, ' BHK')).join(', '));
    if (budget[0] || budget[1]) {
      const minF = budget[0] ? formatMoneyValue(budget[0]) : null;
      const maxF = budget[1] ? formatMoneyValue(budget[1]) : null;
      if (minF && maxF) parts.push(`₹${minF} - ₹${maxF}`);
      else if (maxF) parts.push(`Under ₹${maxF}`);
      else if (minF) parts.push(`₹${minF}+`);
    }
    if (types.length) parts.push(types.slice(0, 2).join(', ') + (types.length > 2 ? ` +${types.length - 2}` : ''));
    if (status.length) parts.push(status.join(', '));
    if (postedBy.length) parts.push(postedBy.join(', '));
    subLabel = parts.length ? parts.join(' • ') : 'All Property Types • Any Budget';
  }

  const id = (!placesChanged && entry.id) || `${tab}-${places.join('-')}-${bhks.join('-')}-${types.join('-')}-${budget[0] || 0}-${budget[1] || 0}`.toLowerCase().replace(/[^a-z0-9-]/g, '_');

  // What the search means, independent of how it was spelled or ordered:
  // "2 bhk" + "Sarthak Villa" and "Sarthak villa" + "2BHK" are one entry.
  const sortedLower = (arr) => arr.map((x) => String(x).trim().toLowerCase().replace(/\s+/g, ' ')).filter(Boolean).sort().join('|');
  const key = [tab, sortedLower(places), sortedLower(bhks), sortedLower(types), sortedLower(status), sortedLower(postedBy), budget[0] || 0, budget[1] || 0].join('~');

  return {
    id,
    key,
    tab,
    places,
    city,
    label,
    subLabel,
    filters: {
      types,
      bhks,
      status,
      postedBy,
      budget
    },
    url,
    timestamp,
    at: timestamp
  };
};

/**
 * entry: {
 *   id?: string,
 *   tab?: string,
 *   places?: string[],
 *   city?: string,
 *   label?: string,
 *   subLabel?: string,
 *   filters?: { types?: string[], bhks?: string[], status?: string[], postedBy?: string[], budget?: [number, number|null] },
 *   url: string,
 *   timestamp?: number
 * }
 */
export const addRecentSearch = (entry) => {
  if (!entry?.url && !entry?.label) return;
  const normalized = normalizeSearchEntry(entry);
  if (!normalized) return;

  const existing = getRecentSearches();
  const filtered = existing.filter((s) => {
    if (normalized.key && s.key === normalized.key) return false;
    if (normalized.id && s.id === normalized.id) return false;
    if (normalized.url && s.url === normalized.url) return false;
    if (normalized.label && s.label === normalized.label) return false;
    return true;
  });

  const next = [normalized, ...filtered].slice(0, MAX_SEARCHES);
  writeList(SEARCH_KEY, next);
  return next;
};

export const getRecentSearches = () => {
  // Newest first, so of two entries that now mean the same search
  // ("Rent in X" + "PG in X") the latest one stays.
  const seen = new Set();
  return readList(SEARCH_KEY).map(normalizeSearchEntry).filter((s) => {
    if (!s || seen.has(s.key)) return false;
    seen.add(s.key);
    return true;
  });
};

export const removeRecentSearch = (idOrLabelOrUrl) => {
  if (!idOrLabelOrUrl) return getRecentSearches();
  const target = String(idOrLabelOrUrl).toLowerCase();
  const next = getRecentSearches().filter((s) => {
    if (s.id && String(s.id).toLowerCase() === target) return false;
    if (s.label && String(s.label).toLowerCase() === target) return false;
    if (s.url && String(s.url).toLowerCase() === target) return false;
    return true;
  });
  writeList(SEARCH_KEY, next);
  return next;
};

export const clearRecentSearches = () => {
  writeList(SEARCH_KEY, []);
  return [];
};

/**
 * property: { id, name, image, city, url }
 */
export const addRecentlyViewed = (property) => {
  if (!property?.id) return;
  const existing = readList(VIEW_KEY).filter((p) => p.id !== property.id);
  const next = [{ ...property, at: Date.now() }, ...existing].slice(0, MAX_VIEWED);
  writeList(VIEW_KEY, next);
};

export const getRecentlyViewed = () => readList(VIEW_KEY);
