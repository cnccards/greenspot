const { test } = require('node:test');
const assert = require('node:assert');
const { buildSummary, previousPeriod, localParts } = require('../lib/insights');

const sale = (id, iso, total, extra = {}) => ({
  id, status: 'completed', createdAt: iso, storeId: 1, subtotal: total, discount: 0, tax: 0, total,
  paymentMethod: 'cash', customerId: null, items: [{ strain: 'OG', grams: 3.5, price: total, discount: 0 }], ...extra,
});

test('the previous period is the same number of days just before', () => {
  assert.deepStrictEqual(previousPeriod('2026-12-13', '2026-12-19'), { from: '2026-12-06', to: '2026-12-12' });
  assert.deepStrictEqual(previousPeriod('2026-12-19', '2026-12-19'), { from: '2026-12-18', to: '2026-12-18' });
});

test('times are read in the store time zone, not UTC', () => {
  // 02:30 UTC on Dec 20 is 9:30 pm on Dec 19 in New York.
  const p = localParts('2026-12-20T02:30:00Z', 'America/New_York');
  assert.strictEqual(p.date, '2026-12-19');
  assert.strictEqual(p.hour, 21);
});

test('the summary compares the chosen range with the range before it', () => {
  const orders = [
    sale(1, '2026-12-10T15:00:00Z', 100),           // previous period
    sale(2, '2026-12-19T15:00:00Z', 150),           // current
    sale(3, '2026-12-19T17:00:00Z', 50, { status: 'cancelled' }),
  ];
  const s = buildSummary({ orders, from: '2026-12-17', to: '2026-12-19', tz: 'UTC' });
  assert.strictEqual(s.summary.sales, 1, 'cancelled sales are left out');
  assert.strictEqual(s.summary.revenue, 150);
  assert.strictEqual(s.previous.revenue, 0, 'previous range is Dec 14 to 16');
  assert.strictEqual(s.changes.revenue.changePct, null, 'no change to show from nothing');
  const s2 = buildSummary({ orders, from: '2026-12-10', to: '2026-12-10', tz: 'UTC' });
  assert.strictEqual(s2.summary.revenue, 100);
  assert.strictEqual(s2.previousPeriod.to, '2026-12-09');
});

test('discounts, tax and payment mix add up', () => {
  const orders = [
    sale(1, '2026-12-19T15:00:00Z', 90, { subtotal: 100, discount: 10, tax: 15, total: 90, paymentMethod: 'cash' }),
    sale(2, '2026-12-19T16:00:00Z', 60, { paymentMethod: 'card' }),
  ];
  const s = buildSummary({ orders, from: '2026-12-19', to: '2026-12-19', tz: 'UTC' });
  assert.strictEqual(s.summary.gross, 160);
  assert.strictEqual(s.summary.discounts, 10);
  assert.strictEqual(s.summary.revenue, 150);
  assert.strictEqual(s.summary.discountShare, 0.06);
  assert.strictEqual(s.payments.reduce((x, p) => x + p.share, 0).toFixed(2), '1.00');
});

test('busy times and the daily chart include quiet days and hours', () => {
  const orders = [sale(1, '2026-12-19T15:00:00Z', 40), sale(2, '2026-12-19T15:30:00Z', 60)];
  const s = buildSummary({ orders, from: '2026-12-18', to: '2026-12-19', tz: 'UTC' });
  assert.strictEqual(s.daily.length, 2);
  assert.strictEqual(s.daily[0].sales, 0, 'Dec 18 shows as zero, not missing');
  assert.strictEqual(s.daily[1].revenue, 100);
  assert.strictEqual(s.busyTimes.cells.length, 168);
  assert.strictEqual(s.busyTimes.busiest.hour, 15);
  assert.strictEqual(s.busyTimes.busiest.sales, 2);
});

test('new and returning customers are counted, and anonymous sales are kept apart', () => {
  const orders = [
    sale(1, '2026-12-05T15:00:00Z', 30, { customerId: 7 }),          // returning customer, bought before the range
    sale(2, '2026-12-19T15:00:00Z', 30, { customerId: 7 }),
    sale(3, '2026-12-19T16:00:00Z', 30, { customerId: 8 }),          // first visit
    sale(4, '2026-12-19T17:00:00Z', 30, { customerId: null }),
  ];
  const s = buildSummary({ orders, from: '2026-12-19', to: '2026-12-19', tz: 'UTC' });
  assert.strictEqual(s.customers.identified, 2);
  assert.strictEqual(s.customers.returningCustomers, 1);
  assert.strictEqual(s.customers.newCustomers, 1);
  assert.strictEqual(s.customers.anonymousSales, 1);
  assert.strictEqual(s.customers.returningShare, 0.5);
});

test('bad date ranges are refused', () => {
  assert.throws(() => buildSummary({ orders: [], from: '2026-12-19', to: '2026-12-01' }));
  assert.throws(() => buildSummary({ orders: [], from: '2025-01-01', to: '2026-12-19' }));
});
