// End-to-end check of BHK / typo-tolerant search against a LOCAL MongoDB.
//
//   TEST_MONGODB_URL=mongodb://127.0.0.1:27017/grh_search_test node --test tests/search.integration.test.js
//
// Refuses to run against anything but localhost — backend/.env points at the
// live database. Drops its own test database when finished.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

const url = process.env.TEST_MONGODB_URL || '';
const isLocal = /^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url);

let Property;
let getPublicProperties;
let getListingSuggestions;
let resetSearchVocabulary;

const call = async (fn, query) => {
  let body;
  let status = 200;
  const res = {
    status(c) { status = c; return this; },
    json(b) { body = b; return this; }
  };
  await fn({ query, headers: {}, ip: '127.0.0.1', get: () => '' }, res);
  assert.equal(status, 200, JSON.stringify(body));
  return body;
};
const names = (list) => list.map((p) => p.propertyName);

const base = { status: 'approved', isLive: true, transactionType: 'Sell', createdAt: new Date() };
const SEED = [
  { ...base, propertyName: 'Sarthak Villa - 2 & 3 BHK', propertyType: 'Villa', address: { city: 'Bengaluru', area: 'Whitefield' } },
  { ...base, propertyName: 'Lake View Residency', propertyType: 'Apartment', dynamicData: { bhkType: '2 BHK' }, address: { city: 'Indore', area: 'Vijay Nagar' } },
  { ...base, propertyName: 'Palm Heights', propertyType: 'Apartment', buyDetails: { bhkType: '3BHK' }, address: { city: 'Indore', area: 'Palasia' } },
  { ...base, propertyName: 'Royal Enclave', propertyType: 'Apartment', dynamicData: { bedrooms: 4 }, address: { city: 'Pune', area: 'Baner' } },
  { ...base, propertyName: 'Grand Mansion', propertyType: 'Apartment', dynamicData: { bhkType: '12 BHK' }, address: { city: 'Pune', area: 'Aundh' } },
  { ...base, propertyName: 'Sunrise Towers', propertyType: 'Apartment', description: 'Spacious 2 BHK units near the metro', address: { city: 'Indore', area: 'Rau' } },
  { ...base, propertyName: 'Green Meadows', propertyType: 'Apartment', unitConfigurations: [{ unitType: '2 BHK' }, { unitType: '3 BHK' }], address: { city: 'Indore', area: 'Nipania' } }
];

before(async () => {
  if (!isLocal) return;
  await mongoose.connect(url);
  ({ default: Property } = await import('../models/Property.js'));
  ({ getPublicProperties, getListingSuggestions } = await import('../controllers/propertyController.js'));
  ({ resetSearchVocabulary } = await import('../utils/searchQueryNormalizer.js'));
  await Property.collection.deleteMany({});
  await Property.collection.insertMany(SEED.map((d) => ({ ...d })));
  resetSearchVocabulary();
});

after(async () => {
  if (!isLocal) return;
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

const skip = !isLocal && 'set TEST_MONGODB_URL to a localhost database';

test('"2bhkk" typed as text → only 2 BHK listings, name match first, description-only last', { skip }, async () => {
  const list = await call(getPublicProperties, { areas: '2bhkk', tab: 'buy', transactionType: 'sell' });
  const got = names(list);
  assert.deepEqual([...got].sort(), ['Green Meadows', 'Lake View Residency', 'Sarthak Villa - 2 & 3 BHK', 'Sunrise Towers']);
  assert.equal(got[0], 'Sarthak Villa - 2 & 3 BHK');
  assert.equal(got[got.length - 1], 'Sunrise Towers');
});

test('every spelling gives the same result set', { skip }, async () => {
  const expected = (await call(getPublicProperties, { bhkType: '2BHK' })).map((p) => p.propertyName).sort();
  for (const s of ['2 bhk', '2 BHK', '2bhk', '2-bhk', 'two bhk', '2 bedroom']) {
    const got = names(await call(getPublicProperties, { search: s })).sort();
    assert.deepEqual(got, expected, s);
  }
});

test('"3 BHK" → Sarthak Villa (2 & 3 BHK), Palm Heights, Green Meadows', { skip }, async () => {
  const got = names(await call(getPublicProperties, { bhkType: '3 BHK' }));
  assert.deepEqual([...got].sort(), ['Green Meadows', 'Palm Heights', 'Sarthak Villa - 2 & 3 BHK']);
  assert.equal(got[0], 'Sarthak Villa - 2 & 3 BHK');
});

test('12 BHK never matches 2 BHK', { skip }, async () => {
  const got = names(await call(getPublicProperties, { bhkType: '2BHK' }));
  assert.ok(!got.includes('Grand Mansion'));
});

test('bhkType=2BHK,3BHK,4BHK is a union', { skip }, async () => {
  const got = names(await call(getPublicProperties, { bhkType: '2BHK,3BHK,4BHK' })).sort();
  assert.deepEqual(got, ['Green Meadows', 'Lake View Residency', 'Palm Heights', 'Royal Enclave', 'Sarthak Villa - 2 & 3 BHK', 'Sunrise Towers']);
});

test('typo in project name: "sarthk vila" → Sarthak Villa', { skip }, async () => {
  const got = names(await call(getPublicProperties, { areas: 'sarthk vila' }));
  assert.equal(got[0], 'Sarthak Villa - 2 & 3 BHK');
});

test('city spelling variant: "banglore" → Bengaluru listings', { skip }, async () => {
  const got = names(await call(getPublicProperties, { areas: 'banglore' }));
  assert.deepEqual(got, ['Sarthak Villa - 2 & 3 BHK']);
});

test('BHK + name together: "2bhk sarthak"', { skip }, async () => {
  const got = names(await call(getPublicProperties, { areas: '2bhk sarthak' }));
  assert.deepEqual(got, ['Sarthak Villa - 2 & 3 BHK']);
});

test('paginated response shape is unchanged', { skip }, async () => {
  const body = await call(getPublicProperties, { bhkType: '2BHK', page: '1', limit: '2' });
  assert.equal(body.success, true);
  assert.equal(body.total, 4);
  assert.equal(body.properties.length, 2);
});

test('suggestions: "2bhkk" lists 2 BHK listings, name-stated first, with their configurations', { skip }, async () => {
  const body = await call(getListingSuggestions, { q: '2bhkk', tab: 'buy', transactionType: 'sell' });
  const got = body.suggestions.map((s) => s.name);
  assert.equal(got[0], 'Sarthak Villa - 2 & 3 BHK');
  assert.ok(got.includes('Lake View Residency'));
  assert.ok(got.includes('Green Meadows'));
  assert.ok(!got.includes('Palm Heights'));
  const gm = body.suggestions.find((s) => s.name === 'Green Meadows');
  assert.match(gm.type, /2, 3 BHK/);
});

test('suggestions: a name hit is a project with a link id; an address-only hit is not', { skip }, async () => {
  const body = await call(getListingSuggestions, { q: 'sarthak', tab: 'buy', transactionType: 'sell' });
  const sv = body.suggestions.find((s) => s.name === 'Sarthak Villa - 2 & 3 BHK');
  assert.equal(sv.matchedOn, 'name');
  assert.ok(sv.id);
  const byArea = await call(getListingSuggestions, { q: 'vijay', tab: 'buy', transactionType: 'sell' });
  assert.ok(byArea.suggestions.every((s) => s.matchedOn === 'place'));
});

test('suggestions: localities and cities with counts', { skip }, async () => {
  const body = await call(getListingSuggestions, { q: 'vijay', tab: 'buy', transactionType: 'sell' });
  assert.deepEqual(body.places, [{ kind: 'locality', name: 'Vijay Nagar', city: 'Indore', count: 1 }]);
  const city = await call(getListingSuggestions, { q: 'ind', tab: 'buy', transactionType: 'sell' });
  assert.deepEqual(city.places.filter((p) => p.kind === 'city'), [{ kind: 'city', name: 'Indore', city: 'Indore', count: 4 }]);
  // A typed BHK narrows the places too: the only Vijay Nagar listing is 2 BHK.
  const bhk = await call(getListingSuggestions, { q: '3bhk vijay', tab: 'buy', transactionType: 'sell' });
  assert.deepEqual(bhk.places, []);
});

test('suggestions: nothing in this tab → tells which tab has it', { skip }, async () => {
  const body = await call(getListingSuggestions, { q: 'palm', tab: 'rent', transactionType: 'rent' });
  assert.equal(body.suggestions.length, 0);
  assert.deepEqual(body.otherTabs, [{ tab: 'buy', count: 1 }]);
  const inTab = await call(getListingSuggestions, { q: 'palm', tab: 'buy', transactionType: 'sell' });
  assert.deepEqual(inTab.otherTabs, []);
});

test('suggestions: typo "sarthk" and "sarthak vila" find Sarthak Villa', { skip }, async () => {
  for (const q of ['sarthk', 'sarthak vila', 'sarthk vila']) {
    const body = await call(getListingSuggestions, { q, tab: 'buy', transactionType: 'sell' });
    assert.equal(body.suggestions[0]?.name, 'Sarthak Villa - 2 & 3 BHK', q);
  }
});
