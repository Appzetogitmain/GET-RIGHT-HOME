// Combined search-sheet tabs (Buy/Plots, Rent/PG) against a LOCAL MongoDB.
//
//   TEST_MONGODB_URL=mongodb://127.0.0.1:27017/grh_search_tabs_test node --test tests/searchTabs.integration.test.js
//
// Refuses to run against anything but localhost. Drops its own test database when finished.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

const url = process.env.TEST_MONGODB_URL || '';
const isLocal = /^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url);
const skip = !isLocal && 'set TEST_MONGODB_URL to a localhost database';

let api;
const call = async (fn, query) => {
  let body;
  let status = 200;
  const res = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
  await fn({ query, headers: {}, ip: '127.0.0.1', get: () => '' }, res);
  assert.equal(status, 200, JSON.stringify(body));
  return body;
};
const search = async (query) => (await call(api.getPublicProperties, query)).map((p) => p.propertyName).sort();

const base = { status: 'approved', isLive: true, createdAt: new Date(), address: { city: 'Indore', area: 'Galaxy' } };
const SEED = [
  { ...base, propertyName: 'Flat 2', propertyType: 'Apartment', transactionType: 'Sell', dynamicData: { bhkType: '2 BHK', availability: 'Ready to move' } },
  { ...base, propertyName: 'Flat 3', propertyType: 'Apartment', transactionType: 'Sell', dynamicData: { bhkType: '3 BHK', availability: 'Under construction' } },
  { ...base, propertyName: 'Plot A', propertyType: 'Plot / Land', transactionType: 'Sell' },
  { ...base, propertyName: 'Plot Old', propertyType: 'plot' },
  { ...base, propertyName: 'Rent Flat', propertyType: 'Apartment', transactionType: 'Rent / Lease', rentDetails: { type: '2 BHK' } },
  { ...base, propertyName: 'Boys PG', propertyType: 'Hostel', transactionType: 'Paying Guest' },
  { ...base, propertyName: 'PG Old', propertyType: 'pg', transactionType: 'Sell' },
  { ...base, propertyName: 'Shop', propertyType: 'Retail', transactionType: 'Sell', propertyCategory: 'Commercial' },
  { ...base, propertyName: 'Shop Rent', propertyType: 'Retail', transactionType: 'Rent / Lease', propertyCategory: 'Commercial' }
];
// What the results page sends for each tab.
const BUY_PLOTS = { tab: 'buy-plots', transactionType: 'sell', type: 'all' };
const RENT_PG = { tab: 'rent-pg', type: 'all' };

before(async () => {
  if (!isLocal) return;
  await mongoose.connect(url);
  const { default: Property } = await import('../models/Property.js');
  api = await import('../controllers/propertyController.js');
  const { resetSearchVocabulary } = await import('../utils/searchQueryNormalizer.js');
  await Property.collection.deleteMany({});
  await Property.collection.insertMany(SEED.map((d) => ({ ...d })));
  resetSearchVocabulary();
});

after(async () => {
  if (!isLocal) return;
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

test('Buy/Plots → homes for sale and plots, nothing else', { skip }, async () => {
  assert.deepEqual(await search(BUY_PLOTS), ['Flat 2', 'Flat 3', 'Plot A', 'Plot Old']);
  assert.deepEqual(await search({ ...BUY_PLOTS, areas: 'Galaxy' }), ['Flat 2', 'Flat 3', 'Plot A', 'Plot Old']);
});

test('Rent/PG → rentals and PGs, nothing else', { skip }, async () => {
  assert.deepEqual(await search(RENT_PG), ['Boys PG', 'PG Old', 'Rent Flat']);
});

test('single tabs and Commercial are unchanged', { skip }, async () => {
  assert.deepEqual(await search({ tab: 'buy' }), ['Flat 2', 'Flat 3']);
  assert.deepEqual(await search({ tab: 'plots' }), ['Plot A', 'Plot Old']);
  assert.deepEqual(await search({ tab: 'rent' }), ['Rent Flat']);
  assert.deepEqual(await search({ tab: 'pg' }), ['Boys PG', 'PG Old']);
  assert.deepEqual(await search({ tab: 'commercial', propertyCategory: 'Commercial' }), ['Shop', 'Shop Rent']);
});

test('Buy/Plots: bedroom and construction filters narrow homes, keep plots', { skip }, async () => {
  assert.deepEqual(await search({ ...BUY_PLOTS, bhkType: '2BHK' }), ['Flat 2', 'Plot A', 'Plot Old']);
  assert.deepEqual(await search({ ...BUY_PLOTS, availability: 'Ready to move' }), ['Flat 2', 'Plot A', 'Plot Old']);
  assert.deepEqual(await search({ ...BUY_PLOTS, bhkType: '2BHK', subType: 'Apartment' }), ['Flat 2']);
  assert.deepEqual(await search({ ...BUY_PLOTS, subType: 'Plot / Land' }), ['Plot A', 'Plot Old']);
  // Outside the combined tab the bedroom filter stays strict.
  assert.deepEqual(await search({ tab: 'buy', bhkType: '2BHK' }), ['Flat 2']);
});

test('suggestions follow the combined tab', { skip }, async () => {
  const names = async (q) => (await call(api.getListingSuggestions, q)).suggestions.map((s) => s.name).sort();
  assert.deepEqual(await names({ q: 'galaxy', tab: 'rent-pg', transactionType: 'rent,pg' }), ['Boys PG', 'PG Old', 'Rent Flat']);
  const none = await call(api.getListingSuggestions, { q: 'boys', tab: 'buy-plots', transactionType: 'sell' });
  assert.deepEqual(none.otherTabs, [{ tab: 'pg', count: 1 }]);
});
