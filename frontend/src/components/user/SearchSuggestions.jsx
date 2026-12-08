import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Building2, ChevronRight, Clock, MapPin, Search } from 'lucide-react';
import { api } from '../../services/apiService';
import { addRecentSearch, getRecentSearches } from '../../utils/recentActivity';
import { getPreferredCity } from '../../utils/locationPreference';

/**
 * Portal-style search dropdown, grouped like other property apps:
 *
 *   Projects & Properties — listings named like the text; opens the property page.
 *   Localities & Cities   — places that have listings; opens results for that place.
 *   Popular searches      — "2 BHK Ready to Move Villa in Indore" phrases built
 *                           from real inventory, so they never land on an empty page.
 *   Found in <tab>        — only when this tab has nothing for the text.
 *
 * Everything comes from uploaded listings, never a places API. With an empty box
 * it shows the user's recent searches.
 *
 * onSelect(row)      — row has { label, url }; the parent navigates to row.url.
 * onPickPlace(name)  — optional: lets the parent run its own search for a place so
 *                      filters already chosen around the box are kept.
 */

const DEBOUNCE_MS = 250;
const MAX_PROJECTS = 6;
const MAX_PHRASES = 4;

// URL params that put a results page on a given tab (same as the mobile sheet).
const TAB_PARAMS = {
  buy: { tab: 'buy', transactionType: 'sell' },
  rent: { tab: 'rent', transactionType: 'rent' },
  pg: { tab: 'pg', transactionType: 'pg', propertyCategory: 'pg' },
  commercial: { tab: 'commercial', propertyCategory: 'Commercial' },
  plots: { tab: 'plots', transactionType: 'sell', subType: 'Plot / Land' }
};
const TAB_LABEL = { buy: 'Buy', rent: 'Rent', pg: 'PG', commercial: 'Commercial', plots: 'Plots/Land' };

const GROUP_TITLE = {
  project: 'Projects & Properties',
  place: 'Localities & Cities',
  phrase: 'Popular searches',
  otherTab: ''
};

const EMPTY = { projects: [], places: [], phrases: [], otherTabs: [] };

const SearchSuggestions = ({ query, open, onSelect, onPickPlace, onClose, tab, transactionType, propertyCategory, className = '' }) => {
  const [data, setData] = useState(EMPTY);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef(null);
  // Lets a slow response for an older query be discarded when a newer one has
  // already been issued, so results can't arrive out of order.
  const requestIdRef = useRef(0);

  const term = query.trim();
  const recent = useMemo(() => (open && !term ? getRecentSearches() : []), [open, term]);

  useEffect(() => {
    // A new query invalidates whatever was highlighted.
    setActiveIndex((prev) => (prev === -1 ? prev : -1));

    if (!open || term.length < 2) {
      setData((prev) => (prev === EMPTY ? prev : EMPTY));
      setLoading((prev) => (prev ? false : prev));
      return undefined;
    }

    const requestId = ++requestIdRef.current;
    setLoading(true);

    // Debounced so typing doesn't fire a request per keystroke.
    const timer = setTimeout(async () => {
      const params = {
        q: term,
        city: getPreferredCity() || undefined,
        tab: tab || undefined,
        transactionType: transactionType || undefined,
        propertyCategory: propertyCategory || undefined
      };
      const [listing, phrases] = await Promise.all([
        api.get('/properties/listing-suggestions', { params: { ...params, limit: 12 } }).then((r) => r.data || {}).catch(() => ({})),
        api.get('/properties/suggestions', { params: { ...params, limit: MAX_PHRASES } }).then((r) => r.data?.suggestions || []).catch(() => [])
      ]);
      if (requestId !== requestIdRef.current) return; // superseded
      setData({
        projects: (listing.suggestions || []).filter((s) => s.matchedOn !== 'place').slice(0, MAX_PROJECTS),
        places: listing.places || [],
        phrases: phrases.slice(0, MAX_PHRASES),
        otherTabs: listing.otherTabs || []
      });
      setLoading(false);
    }, DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [term, open, tab, transactionType, propertyCategory]);

  // Close when focus moves away from the box + list together.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) onClose?.();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, onClose]);

  // One flat, keyboard-navigable list; group headers are drawn between rows.
  const rows = useMemo(() => {
    if (!term) {
      return recent.map((r, i) => ({ key: `recent-${r.id || i}`, group: 'recent', label: r.label, url: r.url, raw: r }));
    }
    const placeUrl = (name) => {
      const p = new URLSearchParams();
      if (tab) p.set('tab', tab);
      if (transactionType) p.set('transactionType', transactionType);
      if (propertyCategory) p.set('propertyCategory', propertyCategory);
      p.set('areas', name);
      return `/search?${p.toString()}`;
    };
    const nothingHere = !data.projects.length && !data.places.length;
    return [
      ...data.projects.map((s) => ({
        key: `project-${s.id}`,
        group: 'project',
        label: s.name,
        sub: [s.type, s.where].filter(Boolean).join(' • '),
        url: `/property/${s.slug || s.id}`,
        property: s
      })),
      ...data.places.map((pl) => ({
        key: `place-${pl.kind}-${pl.name}-${pl.city}`,
        group: 'place',
        label: pl.kind === 'locality' && pl.city ? `${pl.name}, ${pl.city}` : pl.name,
        sub: pl.kind === 'city' ? 'City' : 'Locality',
        count: pl.count,
        url: placeUrl(pl.name),
        place: pl
      })),
      ...data.phrases.map((s, i) => ({ key: `phrase-${i}-${s.label}`, group: 'phrase', label: s.label, count: s.count, url: s.url })),
      ...(nothingHere ? data.otherTabs : []).map((o) => ({
        key: `tab-${o.tab}`,
        group: 'otherTab',
        label: `Found ${o.count}${o.count >= 99 ? '+' : ''} for "${term}" in ${TAB_LABEL[o.tab] || o.tab}`,
        url: `/search?${new URLSearchParams({ ...(TAB_PARAMS[o.tab] || {}), areas: term }).toString()}`
      }))
    ];
  }, [term, recent, data, tab, transactionType, propertyCategory]);

  const choose = (row) => {
    if (row.group === 'project') {
      // Saved to recents so the property is one click away next time.
      addRecentSearch({ id: `property-${row.property.id}`, label: row.label, subLabel: row.sub, url: row.url });
    }
    if (row.group === 'place' && onPickPlace) {
      onPickPlace(row.place.name, row);
      return;
    }
    onSelect?.(row);
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') { onClose?.(); return; }
      if (!rows.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => (i + 1) % rows.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => (i <= 0 ? rows.length - 1 : i - 1));
      } else if (e.key === 'Enter' && activeIndex >= 0 && rows[activeIndex]) {
        e.preventDefault();
        // Stops the input's own Enter handler from also running a text search.
        e.stopImmediatePropagation();
        choose(rows[activeIndex]);
      }
    };
    // Capture phase: runs before the input's onKeyDown.
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, rows, activeIndex]);

  if (!open) return null;
  const empty = rows.length === 0;
  if (!loading && empty && !term) return null;

  const icon = (group) => {
    if (group === 'recent') return <Clock size={14} className="mt-0.5 shrink-0 text-gray-400" />;
    if (group === 'project') return <Building2 size={14} className="mt-0.5 shrink-0 text-gray-400" />;
    if (group === 'place') return <MapPin size={14} className="mt-0.5 shrink-0 text-gray-400" />;
    if (group === 'otherTab') return <Search size={14} className="mt-0.5 shrink-0 text-blue-600" />;
    return <ArrowUpRight size={14} className="mt-0.5 shrink-0 text-gray-400" />;
  };

  return (
    <div
      ref={containerRef}
      className={`absolute left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-2xl shadow-xl overflow-hidden z-50 ${className}`}
    >
      {!term && (
        <p className="px-4 pt-3 pb-1 text-[10px] font-black uppercase tracking-widest text-gray-400">
          Recent searches
        </p>
      )}

      {loading && empty && (
        <div className="px-4 py-3 flex items-center gap-2 text-[13px] text-gray-400">
          <Search size={14} className="animate-pulse" /> Searching…
        </div>
      )}

      {!loading && empty && term.length >= 2 && (
        <div className="px-4 py-3 text-center text-[13px] text-gray-500">
          No listings found for "{term}"
        </div>
      )}

      <ul className="max-h-[60vh] overflow-y-auto">
        {rows.map((row, idx) => {
          const title = term && GROUP_TITLE[row.group];
          const newGroup = idx === 0 || rows[idx - 1].group !== row.group;
          return (
            <React.Fragment key={row.key}>
              {title && newGroup && (
                <li className="bg-gray-50 px-4 pt-2.5 pb-1 text-[11px] font-semibold text-gray-500">{title}</li>
              )}
              <li>
                <button
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => choose(row)}
                  className={`w-full text-left px-4 py-2.5 flex items-start gap-2.5 transition-colors ${
                    idx === activeIndex ? 'bg-blue-50' : 'hover:bg-gray-50'
                  }`}
                >
                  {icon(row.group)}
                  {/* One line per row — a wrapped label makes the list hard to
                      scan. `truncate` needs the min-w-0 on its flex parent to work. */}
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-medium text-gray-800 leading-snug truncate" title={row.label}>
                      {row.label}
                    </span>
                    {row.sub && (
                      <span className="block truncate text-[11px] text-gray-400">
                        {row.sub}
                        {row.group === 'place' && typeof row.count === 'number' ? ` • ${row.count} ${row.count === 1 ? 'property' : 'properties'}` : ''}
                      </span>
                    )}
                  </span>
                  {row.group === 'phrase' && typeof row.count === 'number' && (
                    <span className="shrink-0 text-[10px] font-bold text-gray-400 mt-0.5">{row.count}</span>
                  )}
                  {(row.group === 'project' || row.group === 'otherTab') && (
                    <ChevronRight size={14} className="mt-0.5 shrink-0 text-gray-300" />
                  )}
                </button>
              </li>
            </React.Fragment>
          );
        })}
      </ul>
    </div>
  );
};

export default SearchSuggestions;
