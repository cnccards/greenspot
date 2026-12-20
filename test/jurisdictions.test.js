// Stores can only be set up in adult-use states. Medical-only and no-market states are locked.
const test = require('node:test');
const assert = require('node:assert');
const { saleStatus, salesBlockedReason, needsSupportReview, ADULT_USE_STATES } = require('../lib/jurisdictions');

test('adult-use states are open; Wisconsin and medical-only states are locked', () => {
  assert.strictEqual(ADULT_USE_STATES.length, 23);
  for (const code of ['NY', 'MI', 'IL', 'AZ']) assert.strictEqual(salesBlockedReason(code), null, code);
  assert.strictEqual(saleStatus('WI'), 'not-legal');
  assert.match(salesBlockedReason('VA'), /July 1, 2027/);
  assert.match(salesBlockedReason('WI'), /not legal in Wisconsin/);
  assert.strictEqual(saleStatus('TX'), 'medical-only');
  assert.strictEqual(salesBlockedReason('TX'), null);
  assert.strictEqual(needsSupportReview('TX'), true);
  assert.strictEqual(needsSupportReview('NY'), false);
});

test('Nebraska limit is held until the Governor signs off, then it flows in with one switch', () => {
  const { PENDING_RULES, rulesFor } = require('../lib/jurisdictions');
  assert.strictEqual(PENDING_RULES.NE.signedOff, false);
  assert.strictEqual(rulesFor('NE').suggested.onlinePurchaseLimitGrams, undefined);
  PENDING_RULES.NE.signedOff = true;
  try {
    assert.strictEqual(rulesFor('NE').suggested.onlinePurchaseLimitGrams, 141.75);
  } finally {
    PENDING_RULES.NE.signedOff = false;
  }
  assert.strictEqual(rulesFor('NE').suggested.onlinePurchaseLimitGrams, undefined);
});
