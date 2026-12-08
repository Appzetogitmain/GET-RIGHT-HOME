// utils/searchQueryNormalizer.js
//
// One place that understands what people type into the property search box,
// shared by the results endpoint and the autocomplete endpoints:
//
//   * BHK in any spelling — "2 bhk", "2bhk", "2BHK", "2-bhk", "2 b h k",
//     "2bhkk", "2bk", "2 bed", "2 bedrooms", "two bhk", "1rk", "4+ bhk",
//     "2 & 3 bhk", "2/3 bhk", "1-3 bhk".
//   * Typos in names / localities / cities — "sarthk vila" → "Sarthak Villa",
//     "banglore" → "Bangalore" / "Bengaluru".
//
// Keep the BHK grammar in sync with frontend/src/utils/bhkQuery.js.

import Property from '../models/Property.js';
import { escapeRegex } from './escapeRegex.js';

// ---------------------------------------------------------------------------
// BHK intent
// ---------------------------------------------------------------------------

const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
const NUM = '(?:\\d{1,2}|one|two|three|four|five|six|seven|eight)';
const SEP = '\\s*(?:,|&|/|\\band\\b|\\bor\\b|-|\\bto\\b)\\s*';
const UNIT = '(?:b\\s*h+\\s*k+s?|b\\s*k+|bed(?:\\s*ro+m+s?)?s?|r\\s*k+)';
const BHK_SOURCE = `(^|[^a-z0-9.])(${NUM}(?:${SEP}${NUM})*)\\s*(\\+)?\\s*-?\\s*(${UNIT})(?![a-z])`;

const toNum = (s) => {
  const t = String(s).trim().toLowerCase();
  if (/^\d+$/.test(t)) return parseInt(t, 10);
  return NUM_WORDS[t] || null;
};

const expandList = (list) => {
  const out = [];
  const tokens = String(list).match(new RegExp(`${NUM}|-|\\bto\\b`, 'gi')) || [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tk = tokens[i].toLowerCase();
    if ((tk === '-' || tk === 'to') && out.length && i + 1 < tokens.length) {
      const from = out[out.length - 1];
      const to = toNum(tokens[i + 1]);
      if (to && to > from && to - from <= 6) {
        for (let n = from + 1; n < to; n += 1) out.push(n);
      }
      continue;
    }
    const n = toNum(tk);
    if (n) out.push(n);
  }
  return out;
};

/**
 * Pulls every BHK mention out of free text.
 * @returns {{ bhks: Array<{num:number, plus:boolean}>, values: string[], rest: string }}
 *   values are the canonical filter spellings ("2BHK", "4+BHK").
 */
export const extractBhkIntents = (text) => {
  const bhks = [];
  const seen = new Set();
  const rest = String(text || '').replace(new RegExp(BHK_SOURCE, 'gi'), (m, lead, list, plus) => {
    const nums = expandList(list);
    if (!nums.length || nums.some((n) => n > 20)) return m;
    nums.forEach((num, i) => {
      const isPlus = !!plus && i === nums.length - 1;
      const key = `${num}${isPlus ? '+' : ''}`;
      if (seen.has(key)) return;
      seen.add(key);
      bhks.push({ num, plus: isPlus });
    });
    return `${lead} `;
  });
  return {
    bhks,
    values: bhks.map((b) => `${b.num}${b.plus ? '+' : ''}BHK`),
    rest: rest.replace(/\s+/g, ' ').trim()
  };
};

/**
 * Parses a bhkType URL value list ("2BHK,3 BHK,4+BHK,1 RK,2") into intents.
 * Values that aren't a BHK at all ("Studio") come back in `other`.
 */
export const parseBhkValues = (raw) => {
  const intents = [];
  const other = [];
  const seen = new Set();
  String(raw || '').split(',').map((s) => s.trim()).filter(Boolean).forEach((v) => {
    const bare = v.match(/^(\d{1,2})\s*(\+)?$/);
    const found = bare
      ? [{ num: parseInt(bare[1], 10), plus: !!bare[2] }]
      : extractBhkIntents(v).bhks;
    if (!found.length) { other.push(v); return; }
    found.forEach((b) => {
      const key = `${b.num}${b.plus ? '+' : ''}`;
      if (!seen.has(key)) { seen.add(key); intents.push(b); }
    });
  });
  return { intents, other };
};

// A number that is part of a list sharing one unit: "2 & 3 BHK", "2/3 BHK",
// "2, 3, 4 BHK", "2-3 BHK". The leading [^0-9.] stops "12 BHK" / "2.5 BHK"
// from counting as 2 BHK.
const LIST_TAIL = '(?:\\s*(?:,|&|/|and|or|-|to)\\s*\\d{1,2})*';
const TEXT_UNIT = '(?:b\\s*h\\s*k|bed)';
const TEXT_UNIT_RK = '(?:b\\s*h\\s*k|bed|r\\s*k)';

const numClass = (b) => {
  if (!b.plus) return String(b.num);
  return b.num <= 9 ? `(?:[${b.num}-9]|[1-9]\\d)` : '[1-9]\\d';
};

/** Regex source matching one BHK intent inside free text / a config label. */
export const bhkTextSource = (b) => {
  const unit = b.num === 1 && !b.plus ? TEXT_UNIT_RK : TEXT_UNIT;
  const n = numClass(b);
  // Either the number is the head of a list ("2 & 3 BHK"), or it closes one
  // ("2 & 3 BHK" for 3 — plain "(non-digit)3 BHK"), or the value is a bare number.
  return `(?:^|[^0-9.])${n}${LIST_TAIL}\\s*\\+?\\s*${unit}|^${n}\\s*\\+?$`;
};

export const bhkCombinedRegex = (intents) => new RegExp(intents.map((b) => `(?:${bhkTextSource(b)})`).join('|'), 'i');

// Where a listing keeps its configuration. Simple listings keep it on one field;
// builder projects keep it per unit (promoted to `unitConfigurations`).
export const BHK_STRUCTURED_FIELDS = [
  'dynamicData.bhkType',
  'dynamicData.bhk',
  'dynamicData.bedrooms',
  'rentDetails.type',
  'buyDetails.bhkType',
  'buyDetails.type',
  'unitConfigurations.unitType',
  'unitConfigurations.villaType',
  'dynamicData.unitConfigurations.unitType',
  'dynamicData.villaConfigurations.villaType',
  'dynamicData.rentalConfigurations.unitType',
  'dynamicData.villaTypes',
  'dynamicData.floorPlans.configName'
];
export const BHK_NAME_FIELDS = ['propertyName', 'propertyTitle', 'title'];
export const BHK_DESCRIPTION_FIELDS = ['description', 'shortDescription'];
const BHK_NUMBER_FIELDS = ['dynamicData.bedrooms', 'dynamicData.bhk'];

/**
 * $match clause for "listing offers any of these configurations".
 * @param {Array<{num, plus}>} intents
 * @param {string[]} other non-numeric values ("Studio")
 * @param {{ includeDescription?: boolean }} opts
 */
export const buildBhkMatch = (intents, other = [], { includeDescription = true } = {}) => {
  const regexList = intents.map((b) => new RegExp(bhkTextSource(b), 'i'));
  other.forEach((o) => regexList.push(new RegExp(escapeRegex(o), 'i')));
  const fields = [
    ...BHK_STRUCTURED_FIELDS,
    ...BHK_NAME_FIELDS,
    ...(includeDescription ? BHK_DESCRIPTION_FIELDS : [])
  ];
  const or = regexList.length ? fields.map((f) => ({ [f]: { $in: regexList } })) : [];
  const exact = intents.filter((b) => !b.plus).map((b) => b.num);
  const plusMin = intents.filter((b) => b.plus).map((b) => b.num);
  BHK_NUMBER_FIELDS.forEach((f) => {
    if (exact.length) or.push({ [f]: { $in: exact } });
    if (plusMin.length) or.push({ [f]: { $gte: Math.min(...plusMin) } });
  });
  return { $or: or };
};

// Aggregation helpers: any field (string, number, array, missing) as one string.
const asString = (path) => ({ $convert: { input: `$${path}`, to: 'string', onError: '', onNull: '' } });
const joined = (path) => ({
  $let: {
    vars: { v: `$${path}` },
    in: {
      $cond: [
        { $isArray: '$$v' },
        {
          $reduce: {
            input: '$$v',
            initialValue: '',
            in: { $concat: ['$$value', ' | ', { $convert: { input: '$$this', to: 'string', onError: '', onNull: '' } }] }
          }
        },
        { $convert: { input: '$$v', to: 'string', onError: '', onNull: '' } }
      ]
    }
  }
});
const anyMatches = (paths, regex, toStr = joined) => ({
  $or: paths.map((p) => ({ $regexMatch: { input: toStr(p), regex } }))
});

/**
 * Relevance points for how strongly a listing states the asked configuration:
 *   in its name/title  → 30 (e.g. "Sarthak Villa – 2 & 3 BHK")
 *   in structured data → 20
 *   only in the description → 5
 */
export const buildBhkScore = (intents) => {
  if (!intents.length) return 0;
  const rx = bhkCombinedRegex(intents);
  const exact = intents.filter((b) => !b.plus).map((b) => b.num);
  const plusMin = intents.filter((b) => b.plus).map((b) => b.num);
  const numericHit = {
    $or: BHK_NUMBER_FIELDS.flatMap((f) => {
      const n = { $convert: { input: `$${f}`, to: 'double', onError: null, onNull: null } };
      const arms = [];
      if (exact.length) arms.push({ $in: [n, exact] });
      if (plusMin.length) arms.push({ $gte: [{ $ifNull: [n, -1] }, Math.min(...plusMin)] });
      return arms;
    })
  };
  return {
    $cond: [
      anyMatches(BHK_NAME_FIELDS, rx, asString),
      30,
      {
        $cond: [
          { $or: [anyMatches(BHK_STRUCTURED_FIELDS, rx), numericHit] },
          20,
          { $cond: [anyMatches(BHK_DESCRIPTION_FIELDS, rx, asString), 5, 0] }
        ]
      }
    ]
  };
};

/** Every configuration a listing offers, as display strings ("2 BHK", "3 BHK"). */
export const collectListingBhks = (p) => {
  const vals = [];
  const push = (v) => {
    if (v === undefined || v === null || v === '') return;
    if (Array.isArray(v)) { v.forEach(push); return; }
    if (typeof v === 'object') return;
    const s = String(v).trim();
    const bare = s.match(/^(\d{1,2})\s*(\+)?$/);
    if (bare) { vals.push(`${bare[1]}${bare[2] || ''} BHK`); return; }
    extractBhkIntents(s).bhks.forEach((b) => vals.push(`${b.num}${b.plus ? '+' : ''} BHK`));
  };
  const dd = p.dynamicData || {};
  [dd.bhkType, dd.bhk, dd.bedrooms, p.buyDetails?.bhkType, p.rentDetails?.type, p.buyDetails?.type].forEach(push);
  (Array.isArray(p.unitConfigurations) ? p.unitConfigurations : []).forEach((u) => { push(u?.unitType); push(u?.villaType); });
  (Array.isArray(dd.unitConfigurations) ? dd.unitConfigurations : []).forEach((u) => push(u?.unitType));
  (Array.isArray(dd.villaConfigurations) ? dd.villaConfigurations : []).forEach((u) => push(u?.villaType));
  push(dd.villaTypes);
  [p.propertyName, p.propertyTitle, p.title].forEach(push);
  return [...new Set(vals)].sort((a, b) => parseFloat(a) - parseFloat(b));
};

// ---------------------------------------------------------------------------
// Typo tolerance for names / localities / cities
// ---------------------------------------------------------------------------

// Same place, different spelling. Matching any one of a group also searches the rest.
const CITY_ALIASES = [
  ['bengaluru', 'bangalore', 'banglore', 'bengalore', 'bangaluru', 'blr'],
  ['gurugram', 'gurgaon'],
  ['mumbai', 'bombay'],
  ['kolkata', 'calcutta'],
  ['chennai', 'madras'],
  ['pune', 'poona'],
  ['mysuru', 'mysore'],
  ['mangaluru', 'mangalore'],
  ['thiruvananthapuram', 'trivandrum'],
  ['kochi', 'cochin'],
  ['vadodara', 'baroda'],
  ['puducherry', 'pondicherry'],
  ['prayagraj', 'allahabad'],
  ['hubballi', 'hubli'],
  ['belagavi', 'belgaum'],
  ['kalaburagi', 'gulbarga'],
  ['new delhi', 'delhi']
];

export const cityAliasesFor = (term) => {
  const t = String(term || '').trim().toLowerCase();
  const group = CITY_ALIASES.find((g) => g.includes(t));
  return group ? group.filter((x) => x !== t) : [];
};

/** Lowercase, punctuation → space, collapse doubled letters ("villa" → "vila"). */
const squash = (s) => String(s || '')
  .toLowerCase()
  .replace(/[^a-z0-9 ]+/g, ' ')
  .replace(/([a-z])\1+/g, '$1')
  .replace(/\s+/g, ' ')
  .trim();

/**
 * Regex source that forgives doubled letters and spacing: "sarthak villa"
 * matches "SarthakVilla", "Sarthak  Villa", "Sarthak-Vila".
 */
export const looseSource = (term) => {
  const s = squash(term).slice(0, 60);
  if (!s) return '';
  return s.split(' ').map((w) => Array.from(w).map((ch) => `${escapeRegex(ch)}+`).join('')).join('[\\s\\-_.,/]*');
};

export const levenshtein = (a, b) => {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
};

const allowedEdits = (len) => (len < 4 ? 0 : len <= 6 ? 1 : len <= 10 ? 2 : 3);

/**
 * Is `query` a typo of `candidate` (or of a run of its words)?
 * "sarthk vila" ~ "Sarthak Villa Phase 2"; "banglore" ~ "Bangalore".
 * @returns {number} edit distance, or Infinity if too far
 */
export const fuzzyDistance = (query, candidate) => {
  const q = squash(query);
  const c = squash(candidate);
  if (!q || !c) return Infinity;
  const qNoSpace = q.replace(/ /g, '');
  const max = allowedEdits(qNoSpace.length);
  if (max === 0) return Infinity;
  const qWords = q.split(' ');
  const cWords = c.split(' ');
  let best = Infinity;
  const span = qWords.length;
  for (let k = Math.max(1, span - 1); k <= Math.min(cWords.length, span + 1); k += 1) {
    for (let i = 0; i + k <= cWords.length; i += 1) {
      const win = cWords.slice(i, i + k).join('');
      if (Math.abs(win.length - qNoSpace.length) > max) continue;
      const d = levenshtein(qNoSpace, win);
      if (d < best) best = d;
      if (best === 0) return 0;
    }
  }
  // Prefix typing: "sarthk" while the name is "Sarthak Villa".
  if (best > max && qWords.length === 1) {
    for (const w of cWords) {
      if (w.length > qNoSpace.length) {
        const d = levenshtein(qNoSpace, w.slice(0, qNoSpace.length));
        if (d < best) best = d;
      }
    }
  }
  return best <= max ? best : Infinity;
};

// Distinct names / localities / cities of live listings, cached briefly — the
// typo fallback compares against these instead of scanning listings per keystroke.
const VOCAB_TTL_MS = 5 * 60 * 1000;
let vocabCache = { at: 0, data: null, pending: null };

const NAME_PATHS = ['propertyName', 'propertyTitle', 'title', 'rentDetails.societyName', 'buyDetails.societyName', 'dynamicData.projectName'];
const PLACE_PATHS = ['address.area', 'address.locality', 'dynamicData.locality'];
const CITY_PATHS = ['address.city', 'dynamicData.city', 'address.district'];

const pick = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

export const getSearchVocabulary = async () => {
  if (vocabCache.data && Date.now() - vocabCache.at < VOCAB_TTL_MS) return vocabCache.data;
  if (vocabCache.pending) return vocabCache.pending;
  vocabCache.pending = (async () => {
    try {
      const rows = await Property.find({ status: 'approved', isLive: true })
        .select([...NAME_PATHS, ...PLACE_PATHS, ...CITY_PATHS].join(' '))
        .limit(20000)
        .lean();
      const bucket = () => new Map();
      const data = { names: bucket(), places: bucket(), cities: bucket() };
      const add = (map, v) => {
        if (typeof v !== 'string') return;
        const s = v.trim().replace(/\s+/g, ' ');
        if (s.length < 2 || s.length > 120) return;
        const k = s.toLowerCase();
        if (!map.has(k)) map.set(k, s);
      };
      rows.forEach((r) => {
        NAME_PATHS.forEach((p) => add(data.names, pick(r, p)));
        PLACE_PATHS.forEach((p) => add(data.places, pick(r, p)));
        CITY_PATHS.forEach((p) => add(data.cities, pick(r, p)));
      });
      vocabCache = { at: Date.now(), data, pending: null };
      return data;
    } catch (e) {
      vocabCache.pending = null;
      return { names: new Map(), places: new Map(), cities: new Map() };
    }
  })();
  return vocabCache.pending;
};

/** Test hook: drop the cached vocabulary. */
export const resetSearchVocabulary = () => { vocabCache = { at: 0, data: null, pending: null }; };

/**
 * What a typed name / place term should also search for.
 *
 *   exact:  loose regex source of the term itself (always used)
 *   fuzzy:  real stored spellings it's probably a typo of — only filled when the
 *           term itself matches nothing, so correct input stays precise
 *   isCity: the term (or its correction) is a city, not a project/locality
 */
export const resolveTerm = async (term) => {
  const t = String(term || '').trim();
  const exact = looseSource(t);
  const out = { term: t, exact, fuzzy: [], isCity: false };
  if (!exact) return out;
  const vocab = await getSearchVocabulary();
  const rx = new RegExp(exact, 'i');
  const aliases = cityAliasesFor(t);
  aliases.forEach((a) => out.fuzzy.push(a));

  const hits = (map) => [...map.values()].some((v) => rx.test(v));
  const directCity = hits(vocab.cities);
  const direct = directCity || hits(vocab.names) || hits(vocab.places);
  out.isCity = directCity || aliases.length > 0;
  if (direct) return out;

  const scored = [];
  const scan = (map, kind) => {
    for (const v of map.values()) {
      const d = fuzzyDistance(t, v);
      if (d !== Infinity) scored.push({ v, d, kind });
    }
  };
  scan(vocab.names, 'name');
  scan(vocab.places, 'place');
  scan(vocab.cities, 'city');
  scored.sort((a, b) => a.d - b.d || a.v.length - b.v.length);
  const bestD = scored.length ? scored[0].d : Infinity;
  scored
    .filter((s) => s.d <= bestD + 1)
    .slice(0, 8)
    .forEach((s) => {
      if (!out.fuzzy.some((f) => f.toLowerCase() === s.v.toLowerCase())) out.fuzzy.push(s.v);
      if (s.kind === 'city' && s.d === bestD) out.isCity = true;
    });
  return out;
};

/** Regexes for one resolved term: the loose original plus each correction. */
export const termRegexes = (resolved) => {
  const list = [];
  if (resolved.exact) list.push(new RegExp(resolved.exact, 'i'));
  resolved.fuzzy.forEach((f) => list.push(new RegExp(escapeRegex(f), 'i')));
  return list;
};
