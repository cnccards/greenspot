// The drawer starts with a float. The expected cash includes it, so a normal day is not reported as extra cash.
const crypto = require('crypto');
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { expectedCash, parseFloat_, varianceResult } = require('../lib/cash-close');

test('the opening float is added to the expected drawer, and an empty float counts as zero', () => {
  const none = expectedCash([], 1, '2026-12-24', [], 0);
  assert.strictEqual(none.expected, 0);
  const withFloat = expectedCash([], 1, '2026-12-24', [], 200);
  assert.strictEqual(withFloat.expected, 200);
  // A day with the float counted exactly balances.
  assert.strictEqual(varianceResult(withFloat.expected, 200).status, 'balanced');
});

test('the float must be a sensible number', () => {
  assert.deepStrictEqual(parseFloat_(''), { floatAmount: 0 });
  assert.deepStrictEqual(parseFloat_('150.5'), { floatAmount: 150.5 });
  assert.ok(parseFloat_('-5').error);
  assert.ok(parseFloat_('abc').error);
  assert.ok(parseFloat_('1000000').error);
});

test('the cash close route includes the float and reports it', async () => {
  const { app } = require('../server');
  const srv = await new Promise(resolve => { const x = app.listen(0, () => resolve(x)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const admin = { 'X-Admin-Token': 'test-admin-token' };
  try {
    const plain = await (await fetch(`${base}/api/v1/cash/close?date=2026-12-24&storeId=1`, { headers: admin })).json();
    const floated = await (await fetch(`${base}/api/v1/cash/close?date=2026-12-24&storeId=1&openingFloat=200`, { headers: admin })).json();
    assert.strictEqual(floated.openingFloat, 200);
    assert.strictEqual(Math.round((floated.expected - plain.expected) * 100) / 100, 200, 'the float adds exactly 200');
    const bad = await fetch(`${base}/api/v1/cash/close?date=2026-12-24&storeId=1&openingFloat=-1`, { headers: admin });
    assert.strictEqual(bad.status, 400);
  } finally {
    await new Promise(resolve => srv.close(resolve));
  }
});

test('the bank deposit is the counted cash less the float, and never below zero', async () => {
  const { app } = require('../server');
  const srv = await new Promise(resolve => { const x = app.listen(0, () => resolve(x)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const admin = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };
  try {
    const now = await (await fetch(`${base}/api/v1/cash/close?date=2026-12-18&storeId=1&openingFloat=200`, { headers: admin })).json();
    const counted = now.expected + 60;
    const saved = await (await fetch(`${base}/api/v1/cash/close`, { method: 'POST', headers: admin, body: JSON.stringify({ storeId: 1, date: '2026-12-18', openingFloat: 200, counted, note: 'test day' }) })).json();
    assert.strictEqual(saved.openingFloat, 200);
    assert.strictEqual(saved.deposit, Math.round((counted - 200) * 100) / 100, 'deposit is counted less the float');
    const low = await (await fetch(`${base}/api/v1/cash/close`, { method: 'POST', headers: admin, body: JSON.stringify({ storeId: 1, date: '2026-12-17', openingFloat: 200, counted: 50, note: 'short day' }) })).json();
    assert.strictEqual(low.deposit, 0, 'a short drawer gives no deposit');
  } finally {
    await new Promise(resolve => srv.close(resolve));
  }
});
