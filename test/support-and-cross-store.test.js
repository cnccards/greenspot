const { test } = require('node:test');
const assert = require('node:assert');
const { supportTimes, firstReplyHours, PROMISE_HOURS } = require('../lib/support-time');
const { leadershipReport } = require('../lib/leadership');

const now = new Date('2026-12-21T12:00:00Z');
const issue = (id, createdAt, replyAt) => ({
  id, storeId: 1, status: replyAt ? 'waiting' : 'open', createdAt,
  messages: [{ at: createdAt, by: 'Store admin', text: 'help' }, ...(replyAt ? [{ at: replyAt, by: 'Green Spot CS', text: 'on it' }] : [])],
});

test('the promise is 24 hours and is shown as a sentence', () => {
  assert.strictEqual(PROMISE_HOURS, 24);
  assert.strictEqual(supportTimes([], now).promiseText, 'We reply to every store question within 24 hours.');
});

test('first reply time counts only replies from Green Spot CS', () => {
  assert.strictEqual(firstReplyHours(issue(1, '2026-12-21T00:00:00Z', '2026-12-21T02:00:00Z')), 2);
  assert.strictEqual(firstReplyHours(issue(2, '2026-12-21T00:00:00Z', null)), null);
});

test('the summary reports the average, late replies, and questions waiting past the promise', () => {
  const issues = [
    issue(1, '2026-12-21T00:00:00Z', '2026-12-21T02:00:00Z'),   // 2 hours
    issue(2, '2026-12-19T00:00:00Z', '2026-12-20T06:00:00Z'),   // 30 hours, late
    issue(3, '2026-12-19T06:00:00Z', null),                     // no reply, 54 hours old: overdue
    issue(4, '2026-12-21T10:00:00Z', null),                     // no reply, 2 hours old: fine
  ];
  const t = supportTimes(issues, now);
  assert.strictEqual(t.answered, 2);
  assert.strictEqual(t.averageFirstReplyHours, 16);
  assert.strictEqual(t.repliedLate, 1);
  assert.strictEqual(t.waitingPastPromise, 1);
  assert.deepStrictEqual(t.overdueIssueIds, [3]);
});

test('cross-store: each store row adds up to the company total', () => {
  const sale = (id, storeId, at, total) => ({ id, storeId, status: 'completed', createdAt: at, completedAt: at, saleType: 'adult-use', paymentMethod: 'cash', subtotal: total - 1, discount: 0, tax: 1, total, taxRateVerified: true, items: [{ strain: 'OG', grams: 3.5, price: total - 1, discount: 0 }] });
  const orders = [
    sale(1, 1, '2026-12-21T16:00:00Z', 50),
    sale(2, 1, '2026-12-21T17:00:00Z', 30),
    sale(3, 2, '2026-12-21T18:00:00Z', 70),
  ];
  const r = leadershipReport({
    orders, lots: [], reorder: [], stores: [{ id: 1, name: 'Main', salesOpen: true, features: {}, setupItems: [] }, { id: 2, name: 'Second', salesOpen: true, features: {}, setupItems: [] }],
    tz: 'America/New_York', from: '2026-12-21', to: '2026-12-21', now,
  });
  const rows = r.stores;
  assert.strictEqual(rows.find(s => s.storeId === 1).sales, 2);
  assert.strictEqual(rows.find(s => s.storeId === 2).sales, 1);
  assert.strictEqual(rows.reduce((s, x) => s + x.sales, 0), r.kpis.sales, 'store sales add up to the total');
  assert.strictEqual(Math.round(rows.reduce((s, x) => s + x.revenue, 0) * 100) / 100, r.kpis.revenue, 'store revenue adds up to the total');
});
