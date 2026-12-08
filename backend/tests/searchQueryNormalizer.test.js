// Run: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractBhkIntents,
  parseBhkValues,
  bhkTextSource,
  fuzzyDistance,
  looseSource,
  collectListingBhks,
  cityAliasesFor
} from '../utils/searchQueryNormalizer.js';

const values = (s) => extractBhkIntents(s).values;

test('every common spelling of 2 BHK is understood', () => {
  const spellings = ['2 bhk', '2bhk', '2 BHK', '2BHK', '2-bhk', '2 b h k', '2bhkk', '2 bhkk', '2bk',
    '2 bedroom', '2 bedrooms', '2 bed', '2bedrom', 'two bhk', '2 Bhk ', '2BHKs'];
  for (const s of spellings) {
    const r = extractBhkIntents(s);
    assert.deepEqual(r.values, ['2BHK'], `"${s}"`);
    assert.equal(r.rest, '', `"${s}" should leave no text`);
  }
});

test('other configurations', () => {
  assert.deepEqual(values('1 rk'), ['1BHK']);
  assert.deepEqual(values('1rk'), ['1BHK']);
  assert.deepEqual(values('3BHK flat'), ['3BHK']);
  assert.deepEqual(values('4+ bhk'), ['4+BHK']);
  assert.deepEqual(values('4 + BHK'), ['4+BHK']);
  assert.deepEqual(values('five bhk'), ['5BHK']);
});

test('combined forms expand to each number', () => {
  assert.deepEqual(values('2 & 3 bhk'), ['2BHK', '3BHK']);
  assert.deepEqual(values('2/3 BHK'), ['2BHK', '3BHK']);
  assert.deepEqual(values('2, 3, 4 BHK'), ['2BHK', '3BHK', '4BHK']);
  assert.deepEqual(values('1-3 bhk'), ['1BHK', '2BHK', '3BHK']);
  assert.deepEqual(values('2 and 3 bhk'), ['2BHK', '3BHK']);
});

test('leaves the rest of the query as text', () => {
  assert.deepEqual(extractBhkIntents('2bhkk sarthak villa'), { bhks: [{ num: 2, plus: false }], values: ['2BHK'], rest: 'sarthak villa' });
  assert.equal(extractBhkIntents('3 bhk in bengaluru').rest, 'in bengaluru');
  // Not a BHK: words that merely contain the letters, plain numbers, names.
  assert.deepEqual(values('sarthak villa'), []);
  assert.deepEqual(values('sector 2 bkc'), []);
  assert.deepEqual(values('phase 2'), []);
});

test('bhkType URL values parse into intents (union)', () => {
  const { intents, other } = parseBhkValues('2BHK,3 BHK,4+BHK,1 RK,2,Studio');
  assert.deepEqual(intents, [{ num: 2, plus: false }, { num: 3, plus: false }, { num: 4, plus: true }, { num: 1, plus: false }]);
  assert.deepEqual(other, ['Studio']);
});

test('BHK text regex: 12 BHK is not 2 BHK; lists count for each number', () => {
  const two = new RegExp(bhkTextSource({ num: 2, plus: false }), 'i');
  assert.ok(two.test('2 BHK'));
  assert.ok(two.test('2BHK'));
  assert.ok(two.test('Sarthak Villa - 2 & 3 BHK'));
  assert.ok(two.test('Sarthak Villa 2/3 BHK'));
  assert.ok(two.test('Luxury 3, 2 BHK homes'));
  assert.ok(two.test('2 bedroom flat'));
  assert.ok(two.test('2'));
  assert.ok(!two.test('12 BHK'));
  assert.ok(!two.test('Spacious 12 BHK building'));
  assert.ok(!two.test('2.5 BHK'));
  assert.ok(!two.test('3 BHK'));
  assert.ok(!two.test('2 bathrooms'));

  const three = new RegExp(bhkTextSource({ num: 3, plus: false }), 'i');
  assert.ok(three.test('Sarthak Villa - 2 & 3 BHK'));
  assert.ok(!three.test('13 BHK'));

  const one = new RegExp(bhkTextSource({ num: 1, plus: false }), 'i');
  assert.ok(one.test('1 RK'));

  const fourPlus = new RegExp(bhkTextSource({ num: 4, plus: true }), 'i');
  assert.ok(fourPlus.test('5 BHK'));
  assert.ok(fourPlus.test('4 BHK'));
  assert.ok(fourPlus.test('10 BHK'));
  assert.ok(!fourPlus.test('3 BHK'));
});

test('typo distance for names and cities', () => {
  assert.ok(fuzzyDistance('sarthk vila', 'Sarthak Villa') <= 2);
  assert.ok(fuzzyDistance('sarthak', 'Sarthak Villa') === 0);
  assert.ok(fuzzyDistance('sarthk', 'Sarthak Villa Phase 2') <= 1);
  assert.ok(fuzzyDistance('banglore', 'Bangalore') <= 1);
  assert.equal(fuzzyDistance('xyz', 'Sarthak Villa'), Infinity);
  assert.equal(fuzzyDistance('indore', 'Sarthak Villa'), Infinity);
  assert.deepEqual(cityAliasesFor('banglore').includes('bengaluru'), true);
});

test('loose regex forgives doubled letters and spacing', () => {
  const rx = new RegExp(looseSource('sarthak vila'), 'i');
  assert.ok(rx.test('Sarthak Villa'));
  assert.ok(rx.test('SarthakVilla'));
  assert.ok(new RegExp(looseSource('appartment'), 'i').test('Apartment'));
});

test('collects every configuration a listing offers', () => {
  assert.deepEqual(collectListingBhks({ propertyName: 'Sarthak Villa - 2 & 3 BHK' }), ['2 BHK', '3 BHK']);
  assert.deepEqual(collectListingBhks({ dynamicData: { bhkType: '2BHK' } }), ['2 BHK']);
  assert.deepEqual(
    collectListingBhks({ propertyName: 'Green Heights', unitConfigurations: [{ unitType: '3 BHK' }, { unitType: '4 BHK' }] }),
    ['3 BHK', '4 BHK']
  );
});
