/**
 * Splits free-text search input ("2 bhk", "3BHK Flats in Bengaluru South",
 * "Farm house in Bengaluru") into real filters + leftover place names, so the
 * backend filters by bedrooms / type instead of looking for "2 bhk" in addresses.
 *
 * Tolerates the way people actually type: "2bhkk", "2 b h k", "2 bedroom",
 * "two bhk", "2 & 3 bhk", "vila", "appartment", "farmhose".
 *
 * Returns { places: string[], bhks: string[], subTypes: string[], transactionType?: string }
 */
import { extractBhks } from './bhkQuery';

const FILLER = new Set(['in', 'for', 'at', 'near', 'a', 'the', 'girls', 'boys', 'men', 'women', 'properties', 'property', 'and', 'or', 'with']);
// Generic nouns: dropped on their own ("flats in indore"), kept inside a name ("Green Apartments").
const GENERIC = new Set(['flat', 'flats', 'apartments', 'house', 'houses', 'home', 'homes']);
// Words that describe the listing rather than name it ("luxury villa", "new flats").
const DESCRIBERS = new Set(['luxury', 'new', 'cheap', 'budget', 'furnished', 'independent', 'ready', 'resale', 'big', 'small', 'premium']);

const TYPE_RULES = [
  { re: /\bfarm\s*-?\s*h+o+u*s+e*s?\b/i, subType: 'Farmhouse' },
  { re: /\bvill?a+s?\b/i, subType: 'Independent House / Villa' },
  { re: /\b(?:ap+a?r+t+\s*m+[ae]*n+t*s?|flats?)\b/i, subType: 'Apartment' },
  { re: /\bbuilder\s*floors?\b/i, subType: 'Builder Floor' },
  { re: /\bplots?\b/i, subType: 'Plot / Land' }
];

const TXN_RULES = [
  { re: /\b(rent|rental|lease)\b/i, value: 'rent' },
  { re: /\bpg\b/i, value: 'pg' }
];

const isNamePart = (text, index) => {
  const before = text.slice(0, index).trim().split(/\s+/).filter(Boolean);
  const prev = before[before.length - 1];
  const p = prev ? prev.toLowerCase() : '';
  return !!prev && /[a-z]/i.test(prev) && !FILLER.has(p) && !GENERIC.has(p) && !DESCRIBERS.has(p);
};

export const parseSearchText = (input) => {
  const { bhks, rest: afterBhk } = extractBhks(input);
  let rest = afterBhk;
  const subTypes = [];
  let transactionType;

  TYPE_RULES.forEach(({ re, subType }) => {
    const m = rest.match(re);
    if (!m) return;
    // "Sarthak Villa", "Green Apartments": a type word right after a name word is
    // part of the project's name, not a filter — filtering by it could hide the
    // very listing being searched for. "villa in indore" / "2 bhk villa" are types.
    if (isNamePart(rest, m.index)) return;
    if (!subTypes.includes(subType)) subTypes.push(subType);
    rest = rest.replace(re, ' ');
  });

  TXN_RULES.forEach(({ re, value }) => {
    if (!transactionType && re.test(rest)) {
      transactionType = value;
      rest = rest.replace(re, ' ');
    }
  });

  const words = rest.split(/\s+/).filter((w) => w && !/^[,&/+-]+$/.test(w));
  const kept = [];
  words.forEach((w) => {
    const lw = w.toLowerCase();
    if (FILLER.has(lw) || DESCRIBERS.has(lw)) return;
    // "Green Apartments" keeps its noun; a bare "flats" / "houses" is just filler.
    if (GENERIC.has(lw) && !(kept.length && kept[kept.length - 1] === words[words.indexOf(w) - 1])) return;
    kept.push(w);
  });
  const place = kept.join(' ').trim();

  return { places: place ? [place] : [], bhks, subTypes, transactionType };
};

export default parseSearchText;
