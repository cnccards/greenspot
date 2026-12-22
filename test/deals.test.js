const { test } = require('node:test');
const assert = require('node:assert');
const { matchBuyers, dealsReport } = require('../lib/deals');

const NOW = Date.parse('2026-12-22T12:00:00Z');

test('matchBuyers finds people who already bought the strain', () => {
  const people = [
    { id: 1, name: 'Maya Chen', pastPurchases: ['Gelato'], lastVisit: '2026-12-04' },
    { id: 2, name: 'Priya Shah', pastPurchases: ['Blue Dream'], lastVisit: '2026-12-14' },
    { id: 3, name: 'Sam Okonkwo', pastPurchases: ['Gelato'], lastVisit: '2026-10-21' },
  ];
  const hits = matchBuyers('Gelato', people, 'strain', NOW);
  assert.deepStrictEqual(hits.map((h) => h.name), ['Sam Okonkwo', 'Maya Chen']);
  assert.match(hits[1].line, /Maya, Gelato is on special today/);
  const quiet = matchBuyers('Gelato', people, 'lapsed', NOW);
  assert.deepStrictEqual(quiet.map((h) => h.id), [3]);
});

test('dealsReport counts a sent special and lists lots with none', () => {
  const inventory = [
    { id: 1, sku: 'GE', strain: 'Gelato', quantity: 180, labResult: 'Pass' },
    { id: 2, sku: 'SD', strain: 'Sour Diesel', quantity: 240, labResult: 'Pass' },
    { id: 3, sku: 'BAD', strain: 'Failed', quantity: 10, labResult: 'Fail' },
  ];
  const campaigns = [{
    kind: 'history-special', strain: 'Gelato', price: 28, was: 40,
    reached: [{ id: 1 }, { id: 3 }], redeemed: [{ id: 1 }],
  }];
  const report = dealsReport(inventory, campaigns);
  assert.strictEqual(report.reached, 2);
  assert.strictEqual(report.revenue, 28);
  assert.deepStrictEqual(report.sitting.map((s) => s.strain), ['Sour Diesel']);
});
