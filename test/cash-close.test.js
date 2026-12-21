const { test } = require('node:test');
const assert = require('node:assert');
const { expectedCash, varianceResult, parseCount } = require('../lib/cash-close');

const orders = [
  { id: 1, storeId: 1, status: 'completed', paymentMethod: 'cash', total: 40.5, createdAt: '2026-12-21T14:00:00Z' },
  { id: 2, storeId: 1, status: 'completed', paymentMethod: 'cash', total: 19.5, createdAt: '2026-12-21T18:00:00Z' },
  { id: 3, storeId: 1, status: 'completed', paymentMethod: 'pin_debit', total: 100, createdAt: '2026-12-21T15:00:00Z' },
  { id: 4, storeId: 2, status: 'completed', paymentMethod: 'cash', total: 50, createdAt: '2026-12-21T15:00:00Z' },
  { id: 5, storeId: 1, status: 'cancelled', paymentMethod: 'cash', total: 30, createdAt: '2026-12-21T15:00:00Z' },
  { id: 6, storeId: 1, status: 'completed', paymentMethod: 'cash', total: 25, createdAt: '2026-12-20T15:00:00Z' },
];

test('expected cash counts only completed cash sales for that store and day', () => {
  assert.deepStrictEqual(expectedCash(orders, 1, '2026-12-21'), { expected: 60, salesCount: 2 });
});

test('debit, ACH, cancelled and other-day sales are left out of the drawer', () => {
  assert.strictEqual(expectedCash(orders, 1, '2026-12-19').expected, 0);
});

test('a count that matches is balanced', () => {
  assert.strictEqual(varianceResult(60, 60).status, 'balanced');
});

test('a difference of $2 or less is within tolerance and needs no note', () => {
  const r = varianceResult(60, 58);
  assert.strictEqual(r.status, 'within_tolerance');
  assert.strictEqual(r.needsNote, false);
});

test('more than $2 short or over is flagged and needs a note', () => {
  const short = varianceResult(60, 55);
  assert.strictEqual(short.status, 'short');
  assert.strictEqual(short.difference, -5);
  assert.strictEqual(short.needsNote, true);
  const over = varianceResult(60, 64);
  assert.strictEqual(over.status, 'over');
  assert.strictEqual(over.needsNote, true);
});

test('the count must be a sensible money amount', () => {
  assert.deepStrictEqual(parseCount('60.257'), { counted: 60.26 });
  assert.ok(parseCount('').error);
  assert.ok(parseCount('-4').error);
  assert.ok(parseCount('abc').error);
  assert.ok(parseCount('5000000').error);
});
