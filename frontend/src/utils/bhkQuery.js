// Tolerant BHK detection for free-typed search text.
//
// People type "2 bhk", "2bhk", "2BHK", "2-bhk", "2 b h k", "2bhkk", "2bk",
// "2 bed", "2 bedrooms", "two bhk", "1rk", "4+ bhk", "2 & 3 bhk", "2/3 bhk"…
// All of them must become the same filter value ("2BHK") instead of being sent
// to the backend as a place name that matches nothing.
//
// Keep in sync with backend/utils/searchQueryNormalizer.js (same grammar).

const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
const NUM = '(?:\\d{1,2}|one|two|three|four|five|six|seven|eight)';
const SEP = '\\s*(?:,|&|/|\\band\\b|\\bor\\b|-|\\bto\\b)\\s*';
// bhk, b h k, bhkk, bhks, bk, bed, beds, bedroom(s), bed rooms, bedrom, rk, r k
const UNIT = '(?:b\\s*h+\\s*k+s?|b\\s*k+|bed(?:\\s*ro+m+s?)?s?|r\\s*k+)';

// group 1 = lead boundary, 2 = number list, 3 = "+", 4 = unit
const BHK_SOURCE = `(^|[^a-z0-9.])(${NUM}(?:${SEP}${NUM})*)\\s*(\\+)?\\s*-?\\s*(${UNIT})(?![a-z])`;

const toNum = (s) => {
  const t = String(s).trim().toLowerCase();
  if (/^\d+$/.test(t)) return parseInt(t, 10);
  return NUM_WORDS[t] || null;
};

/**
 * Parses one matched number list ("2 & 3", "1-3", "2") into numbers.
 * "-" / "to" between two numbers is a range and is expanded.
 */
const expandList = (list) => {
  const out = [];
  const re = new RegExp(`${NUM}|-|\\bto\\b`, 'gi');
  const tokens = String(list).match(re) || [];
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

/** "2 bhk" / "2BHK" / "2" / "4+ BHK" / "1 rk" → "2BHK" / "4+BHK" / "1BHK" (or '' if not a BHK value). */
export const normalizeBhkValue = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const bare = raw.match(/^(\d{1,2})\s*(\+)?$/);
  if (bare) return `${bare[1]}${bare[2] ? '+' : ''}BHK`;
  const { bhks, rest } = extractBhks(raw);
  return bhks.length === 1 && !rest ? bhks[0] : '';
};

/**
 * @param {string} text free-typed search text
 * @returns {{ bhks: string[], rest: string }} filter values ("2BHK", "4+BHK") and the text left over
 */
export const extractBhks = (text) => {
  const bhks = [];
  const add = (v) => { if (!bhks.includes(v)) bhks.push(v); };
  const rest = String(text || '').replace(new RegExp(BHK_SOURCE, 'gi'), (m, lead, list, plus) => {
    const nums = expandList(list);
    if (!nums.length || nums.some((n) => n > 20)) return m;
    nums.forEach((n, i) => add(`${n}${plus && i === nums.length - 1 ? '+' : ''}BHK`));
    return `${lead} `;
  });
  return { bhks, rest: rest.replace(/\s+/g, ' ').trim() };
};

export default extractBhks;
