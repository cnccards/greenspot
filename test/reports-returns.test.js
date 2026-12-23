// Payment report: returns come back off the payment method the sale was paid with.
const { test } = require('node:test');
const assert = require('node:assert');
const { groupedSales } = require('../lib/reports');

const cash = { id: 1, status: 'completed', createdAt: '2026-12-18T16:00:00Z', storeId: 1, paymentMethod: 'cash', subtotal: 100, discount: 0, tax: 0, total: 100, items: [{ strain: 'A', grams: 7, price: 100 }] };
const card = { id: 2, status: 'completed', createdAt: '2026-12-18T17:00:00Z', storeId: 1, paymentMethod: 'pin_debit', subtotal: 50, discount: 0, tax: 0, total: 50, items: [{ strain: 'B', grams: 3.5, price: 50 }] };
const split = { id: 3, status: 'completed', createdAt: '2026-12-18T18:00:00Z', storeId: 1, paymentMethod: 'split', subtotal: 100, discount: 0, tax: 0, total: 100,
  payment: { splits: [{ method: 'cash', amount: 60 }, { method: 'pin_debit', amount: 40 }] }, items: [{ strain: 'C', grams: 7, price: 100 }] };

test('a cash return comes off cash revenue and grams, and the sale count stays the same', () => {
  const r = groupedSales([cash, card], { by: 'payment', returns: [{ orderId: 1, refundAmount: 100, lines: [{ grams: 7 }], at: '2026-12-18T19:00:00Z' }] });
  const c = r.rows.find(x => x.group === 'cash');
  assert.strictEqual(c.revenue, 0);
  assert.strictEqual(c.grams, 0);
  assert.strictEqual(c.sales, 1, 'the sale still counts');
  assert.strictEqual(r.rows.find(x => x.group === 'pin_debit').revenue, 50, 'card sales are untouched');
});

test('a return on a split sale comes off each method in the same shares', () => {
  const r = groupedSales([split], { by: 'payment', returns: [{ orderId: 3, refundAmount: 50, lines: [{ grams: 3.5 }], at: '2026-12-18T19:00:00Z' }] });
  assert.strictEqual(r.rows.find(x => x.group === 'cash').revenue, 60 - 30);
  assert.strictEqual(r.rows.find(x => x.group === 'pin_debit').revenue, 40 - 20);
});

test('a return outside the report dates is not netted', () => {
  const r = groupedSales([cash], { by: 'payment', from: '2026-12-18', to: '2026-12-18', returns: [{ orderId: 1, refundAmount: 100, lines: [{ grams: 7 }], at: '2026-12-25T19:00:00Z' }] });
  assert.strictEqual(r.rows.find(x => x.group === 'cash').revenue, 100);
});

test('a return comes off the strain it was for, and off the day it was made', () => {
  const ret = { orderId: 2, refundAmount: 50, lines: [{ line: 0, strain: 'B', grams: 3.5, refund: 50 }], at: '2026-12-18T19:00:00Z' };
  const byStrain = groupedSales([card], { by: 'strain', returns: [ret] });
  assert.strictEqual(byStrain.rows.find(x => x.group === 'B').revenue, 0);
  assert.strictEqual(byStrain.rows.find(x => x.group === 'B').grams, 0);
  const byDay = groupedSales([card], { by: 'day', returns: [{ ...ret, at: '2026-12-19T19:00:00Z' }] });
  assert.strictEqual(byDay.rows.find(x => x.group === '2026-12-18').revenue, 50, 'the sale day keeps its revenue');
  assert.strictEqual(byDay.rows.find(x => x.group === '2026-12-19').revenue, -50, 'the return day takes it back');
});
