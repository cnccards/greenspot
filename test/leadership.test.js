// Leadership figures: calculations tested without the server.
const { test } = require('node:test');
const assert = require('node:assert');
const { leadershipReport, addDays } = require('../lib/leadership');

const sale = (id, at, o = {}) => ({
  id, status: 'completed', createdAt: at, completedAt: at, storeId: 1, saleType: 'adult-use', paymentMethod: 'cash',
  subtotal: 100, discount: 10, tax: 13.5, total: 103.5, taxRateVerified: true,
  items: [{ strain: 'Blue Dream', grams: 7, price: 100, discount: 10 }], ...o,
});

test('sales count on the store-local day, not the UTC day', () => {
  // 23:30 UTC on Dec 18 is 18:30 in New York on Dec 18
  const r = leadershipReport({ orders: [sale(1, '2026-12-18T23:30:00Z')], tz: 'America/New_York', from: '2026-12-18', to: '2026-12-18' });
  assert.strictEqual(r.kpis.sales, 1);
  assert.strictEqual(r.daily[0].sales, 1);
  // 02:00 UTC on Dec 19 is still Dec 18 in New York
  const late = leadershipReport({ orders: [sale(2, '2026-12-19T02:00:00Z')], tz: 'America/New_York', from: '2026-12-18', to: '2026-12-18' });
  assert.strictEqual(late.kpis.sales, 1);
});

test('revenue is before tax and after discounts; tax is split by sale type', () => {
  const med = sale(3, '2026-12-19T15:00:00Z', { saleType: 'medical', subtotal: 50, discount: 0, tax: 0, total: 50, items: [{ strain: 'Gel', grams: 3.5, price: 50, discount: 0 }] });
  const r = leadershipReport({ orders: [sale(1, '2026-12-19T15:00:00Z'), med], tz: 'America/New_York', from: '2026-12-19', to: '2026-12-19' });
  assert.strictEqual(r.kpis.revenue, 140);
  assert.strictEqual(r.kpis.discount, 10);
  assert.strictEqual(r.kpis.adultTax, 13.5);
  assert.strictEqual(r.kpis.medicalTax, 0);
  assert.strictEqual(r.kpis.medicalSales, 1);
  assert.strictEqual(r.kpis.medicalShare, 35.7);
});

test('the comparison uses the same number of days just before the period', () => {
  const r = leadershipReport({
    orders: [sale(1, '2026-12-19T15:00:00Z'), sale(2, '2026-12-12T15:00:00Z', { subtotal: 200, discount: 0 })],
    tz: 'America/New_York', from: '2026-12-16', to: '2026-12-19',
  });
  assert.deepStrictEqual(r.prior, { from: '2026-12-12', to: '2026-12-15' });
  assert.strictEqual(r.kpis.priorRevenue, 200);
  assert.strictEqual(r.kpis.revenueChangePct, -55);
});

test('every day in the period is shown, including days with no sales', () => {
  const r = leadershipReport({ orders: [], tz: 'America/New_York', from: '2026-12-01', to: '2026-12-07' });
  assert.strictEqual(r.daily.length, 7);
  assert.ok(r.daily.every(d => d.sales === 0));
  assert.strictEqual(r.period.days, 7);
});

test('cancelled and open orders are not counted as sales', () => {
  const open = sale(4, '2026-12-19T15:00:00Z', { status: 'pending' });
  const cancelled = sale(5, '2026-12-19T15:00:00Z', { status: 'cancelled' });
  const r = leadershipReport({ orders: [open, cancelled], tz: 'America/New_York', from: '2026-12-19', to: '2026-12-19' });
  assert.strictEqual(r.kpis.sales, 0);
});

test('alerts flag what leadership must act on', () => {
  const r = leadershipReport({
    orders: [sale(1, '2026-12-19T15:00:00Z', { taxRateVerified: false })],
    lots: [{ quantity: 50, category: null, labResult: 'Pending' }],
    reorder: [{ strain: 'Blue Dream', sku: 'BD', daysLeft: 10, onHand: 20 }],
    stores: [{ id: 1, name: 'Brooklyn', salesOpen: false, features: { medical: true }, setupItems: [{ status: 'open', neededFor: 'medical' }] }],
    records: { count: 4, chainOk: false, brokenAt: 3, lastCheckpointAt: null },
    tz: 'America/New_York', from: '2026-12-19', to: '2026-12-19',
  });
  const text = r.alerts.map(a => a.text).join(' | ');
  for (const phrase of ['sales are closed', 'setup question', 'placeholder tax rate', 'does not check out', 'No record check', 'no category', 'lab results', '21 days of stock']) {
    assert.ok(text.includes(phrase), `missing alert: ${phrase}`);
  }
});

test('open setup questions count only for features the store uses', () => {
  const items = [{ status: 'open', neededFor: 'medical' }, { status: 'open', neededFor: 'delivery' }, { status: 'open', neededFor: 'always' }];
  const r = leadershipReport({
    orders: [], tz: 'America/New_York', from: '2026-12-19', to: '2026-12-19',
    stores: [{ id: 1, name: 'A', salesOpen: true, features: { medical: false, delivery: false }, setupItems: items }],
  });
  assert.strictEqual(r.stores[0].openSetup, 1, 'only the question that always applies');
});

test('bad dates are refused, and addDays moves across months', () => {
  assert.throws(() => leadershipReport({ orders: [], from: '2026-12-20', to: '2026-12-19' }), /from and to/);
  assert.strictEqual(addDays('2026-01-01', -1), '2025-12-31');
});

test('the owner email carries the headline figures and what needs attention', () => {
  const { leadershipText } = require('../lib/leadership');
  const r = leadershipReport({ orders: [sale(1, '2026-12-19T15:00:00Z')], stores: [{ id: 1, name: 'S', salesOpen: false, features: {}, setupItems: [] }], tz: 'America/New_York', from: '2026-12-19', to: '2026-12-19' });
  const text = leadershipText(r);
  assert.ok(text.includes('Revenue before tax: $90.00'));
  assert.ok(text.includes('Needs attention:'));
  assert.ok(text.includes('sales are closed'));
});

test('returns come off revenue on the day they were made, before tax', () => {
  // A $90 revenue sale ($103.50 total with tax). A full return refunds $103.50 with tax, which is $90 before tax.
  const o = sale(5, '2026-12-18T16:00:00Z');
  const ret = { orderId: 5, refundAmount: 103.5, at: '2026-12-18T17:00:00Z' };
  const r = leadershipReport({ orders: [o], returns: [ret], tz: 'America/New_York', from: '2026-12-18', to: '2026-12-18' });
  assert.strictEqual(r.kpis.revenue, 90);
  assert.strictEqual(r.kpis.refunds, 90);
  assert.strictEqual(r.kpis.returns, 1);
  assert.strictEqual(r.kpis.netRevenue, 0);
  // A return on a later day does not change this day, and shows in the later window.
  const later = leadershipReport({ orders: [o], returns: [{ ...ret, at: '2026-12-20T17:00:00Z' }], tz: 'America/New_York', from: '2026-12-18', to: '2026-12-18' });
  assert.strictEqual(later.kpis.netRevenue, 90);
  const next = leadershipReport({ orders: [o], returns: [{ ...ret, at: '2026-12-20T17:00:00Z' }], tz: 'America/New_York', from: '2026-12-20', to: '2026-12-20' });
  assert.strictEqual(next.kpis.refunds, 90);
  assert.strictEqual(next.kpis.netRevenue, -90);
});
