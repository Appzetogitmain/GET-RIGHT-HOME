// Lightweight natural-language search parser — turns a free-typed query like
// "2bhk room in indore under 60 lakhs" into structured filters (BHK, property
// type, transaction type, max price, location) instead of passing the whole
// sentence through as one opaque text-match string. Deliberately simple
// (regex/keyword based, no external NLP service) — it only needs to recognise
// the patterns people actually type into a property search box.

import { extractBhks } from './bhkQuery';

const TYPE_KEYWORDS = [
  [/\bvill?a+s?\b/i, 'Independent House / Villa'],
  [/\bindependent house\b/i, 'Independent House / Villa'],
  [/\bplot(s)?\b|\bland\b/i, 'Plot / Land'],
  [/\bstudio\b|\b1\s*rk\b/i, '1 RK / Studio Apartment'],
  [/\bfarmhouse\b/i, 'Farmhouse'],
  [/\boffice(s)?\b/i, 'Office'],
  [/\bshop(s)?\b|\bretail\b|\bshowroom\b/i, 'Retail'],
  [/\bwarehouse\b|\bstorage\b/i, 'Storage'],
  [/\bflat(s)?\b|\bap+a?r+t+\s*m+[ae]*n+t*s?\b|\bhouse\b|\bhome(s)?\b|\broom(s)?\b/i, 'Apartment'],
];

const NAME_BREAKERS = /^(for|properties|property|near|around|in|at|a|an|the|luxury|new|cheap|furnished|independent|ready|resale)$/i;

const FILLER_WORDS =/\b(for|properties|property|near|around|under|below|above|upto|up to|in|at|a|an|the)\b/gi;

/**
 * @param {string} raw the raw text typed into the search box
 * @returns {{ bhk: string|null, subType: string|null, transactionType: string|null, maxPrice: number|null, gender: string|null, propertyCategory: string|null, location: string }}
 */
export function parseSearchQuery(raw) {
  const text = (raw || '').trim();
  const result = { bhk: null, subType: null, transactionType: null, maxPrice: null, gender: null, propertyCategory: null, location: text };
  if (!text) return result;

  let working = ` ${text.toLowerCase()} `;

  // Commercial/residential — otherwise "commercial" just leaks into the
  // location text (e.g. "commercial shops in indore" → location "commercial indore").
  if (/\bcommercial\b/.test(working)) {
    result.propertyCategory = 'Commercial';
    working = working.replace(/\bcommercial\b/g, ' ');
  } else if (/\bresidential\b/.test(working)) {
    result.propertyCategory = 'Residential';
    working = working.replace(/\bresidential\b/g, ' ');
  }

  // Gender modifier — mainly for PG/hostel searches ("PG for girls",
  // "boys hostel"); also keeps these words out of the location text.
  if (/\bgirls?\b|\bladies\b/.test(working)) {
    result.gender = 'Girls';
    working = working.replace(/\bgirls?\b|\bladies\b/g, ' ');
  } else if (/\bboys?\b|\bgents\b|\bmens\b/.test(working)) {
    result.gender = 'Boys';
    working = working.replace(/\bboys?\b|\bgents\b|\bmens\b/g, ' ');
  } else if (/\bco-?ed\b|\bunisex\b/.test(working)) {
    result.gender = 'Co-ed';
    working = working.replace(/\bco-?ed\b|\bunisex\b/g, ' ');
  }

  // BHK / bedroom count — "2bhk", "2 bhk", "2bhkk", "2 b h k", "2bk", "2 bed",
  // "3bedrooms", "1rk", "two bhk", "2 & 3 bhk". Several values are joined with
  // commas, which is exactly what the bhkType URL param takes.
  const { bhks, rest } = extractBhks(working);
  if (bhks.length) {
    result.bhk = bhks.join(',');
    working = ` ${rest} `;
  }

  // Transaction type — an explicit signal in the text wins over whatever tab
  // happens to be selected, matching what the person actually typed.
  if (/\brent(al)?\b|\blease\b|\bfor rent\b/.test(working)) {
    result.transactionType = 'rent';
  } else if (/\bpg\b|\bhostel\b|\bpaying guest\b|\bco-?living\b/.test(working)) {
    result.transactionType = 'pg';
  } else if (/\bbuy\b|\bsale\b|\bfor sale\b|\bpurchase\b/.test(working)) {
    result.transactionType = 'buy';
  }
  working = working.replace(/\brent(al)?\b|\blease\b|\bfor rent\b|\bpg\b|\bhostel\b|\bpaying guest\b|\bco-?living\b|\bbuy\b|\bsale\b|\bfor sale\b|\bpurchase\b/g, ' ');

  // Price ceiling — "under 60 lakhs", "below 25 lakh", "under 1 cr", "upto 50L"
  const priceMatch = working.match(/\b(?:under|below|upto|up to|less than)\s*([\d.]+)\s*(lakhs?|lac|l|crores?|cr)\b/);
  if (priceMatch) {
    const num = parseFloat(priceMatch[1]);
    if (!isNaN(num)) {
      const isCrore = /cr/.test(priceMatch[2]);
      result.maxPrice = Math.round(num * (isCrore ? 10000000 : 100000));
    }
    working = working.replace(priceMatch[0], ' ');
  }

  // Property type — first match wins; "room"/"flat"/"apartment"/"house" all
  // read as a generic residential unit unless a more specific type matched.
  for (const [re, value] of TYPE_KEYWORDS) {
    const m = working.match(re);
    if (m) {
      // "sarthak villa" / "green apartments": the type word belongs to the name.
      const prev = working.slice(0, m.index).trim().split(/\s+/).filter(Boolean).pop();
      if (prev && /[a-z]/.test(prev) && !NAME_BREAKERS.test(prev)) break;
      result.subType = value;
      working = working.replace(re, ' ');
      break;
    }
  }

  // Whatever's left after stripping recognised signals and filler words is
  // the location — "in indore", "near whitefield" all collapse to "indore"/
  // "whitefield" once "in"/"near" themselves are stripped as filler.
  working = working.replace(FILLER_WORDS, ' ').replace(/\s+/g, ' ').trim();
  result.location = working;

  return result;
}
