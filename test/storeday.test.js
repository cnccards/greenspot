// A sale made at 9:30 PM in Michigan is 2:30 AM UTC the next day. It must count for the store's day, not tomorrow.
const { test } = require('node:test');
const assert = require('node:assert');
const { dayOf } = require('../lib/storeday');
const { expectedCash } = require('../lib/cash-close');

test('a late evening sale in Michigan counts for that store day, not the next UTC day', () => {
  assert.strictEqual(dayOf('2026-12-25T02:30:00Z', 'America/Detroit'), '2026-12-24');
  assert.strictEqual(dayOf('2026-12-25T15:00:00Z', 'America/Detroit'), '2026-12-25');
});

test('the drawer count for the store day includes a 9:30 PM cash sale', () => {
  const orders = [{ id: 1, storeId: 1, status: 'completed', createdAt: '2026-12-25T02:30:00.000Z', total: 20, subtotal: 20, paymentMethod: 'cash', payments: [{ method: 'cash', amount: 20 }] }];
  const r = expectedCash(orders, 1, '2026-12-24', [], 0);
  assert.strictEqual(r.salesCount, 1);
});

const { ask } = require('../lib/assistant');
test('the assistant refuses to send messages and answers drawer, tax and hours from the store', () => {
  const now = new Date('2026-12-25T02:30:00Z');
  const refused = ask({ question: 'Can you email my customers a coupon?', now, extras: {} });
  assert.match(refused.answer, /cannot send messages/);
  const tax = ask({ question: 'What is my tax rate?', now, extras: { rules: { taxRate: 0.166, verified: true } } });
  assert.match(tax.answer, /16\.6%/);
  const open = ask({ question: 'Are we open tonight?', now, extras: { openNow: false, hoursText: 'Mon 09:00-21:00' } });
  assert.strictEqual(open.answer, 'Closed right now.');
  const cash = ask({ question: 'How much cash should be in the drawer?', now, extras: { cash: { expected: '$158.58', salesCount: 5 } } });
  assert.match(cash.answer, /\$158\.58/);
});
