// Depth round: customer payment plans, lots waiting on lab results, and the store's open/closed status.
const crypto = require('crypto');
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { dateKey } = require('../lib/hours');

let server, base;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
after(() => new Promise(resolve => server.close(resolve)));
const admin = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };
const call = async (m, p, b, headers = admin) => {
  const r = await fetch(base + p, { method: m, headers, body: b === undefined ? undefined : JSON.stringify(b) });
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch (e) { body = null; }
  return { status: r.status, text, body };
};
const shopper = async () => {
  const acc = { name: 'Plan Tester', email: `plan-${Math.random().toString(36).slice(2)}@example.com`, phone: '555-0166', password: 'correct horse battery', ageConfirmed: true };
  const reg = await call('POST', '/api/account/register', acc, { 'Content-Type': 'application/json' });
  assert.strictEqual(reg.status, 201, reg.text);
  return { Authorization: 'Bearer ' + reg.body.token, 'Content-Type': 'application/json' };
};

test('a payment plan needs one payment marked as the rest, and fixed payments within the subtotal', async () => {
  await call('PUT', '/api/v1/store', { name: 'Plan Store', state: 'MI' });
  const prov = await call('PUT', '/api/v1/stores/1/payment-provider', { provider: 'terminal' });
  assert.strictEqual(prov.status, 200, prov.text);
  const h = await shopper();
  const plan = (p) => call('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 1 }], storeId: 1, paymentPlan: p }, h);
  const good = await plan([{ method: 'cash', amount: 5 }, { method: 'pin_debit', amount: 'rest' }]);
  assert.strictEqual(good.status, 201, good.text);
  assert.strictEqual(good.body.paymentPlan.length, 2, 'the plan is kept on the order');
  assert.strictEqual((await plan([{ method: 'cash', amount: 5 }, { method: 'pin_debit', amount: 5 }])).status, 400, 'one must be the rest');
  assert.strictEqual((await plan([{ method: 'cash', amount: 'rest' }, { method: 'pin_debit', amount: 'rest' }])).status, 400, 'only one rest');
  assert.strictEqual((await plan([{ method: 'cash', amount: 5 }, { method: 'cash', amount: 'rest' }])).status, 400, 'each method once');
  assert.strictEqual((await plan([{ method: 'cash', amount: 9999 }, { method: 'pin_debit', amount: 'rest' }])).status, 400, 'fixed part over the subtotal');
  assert.strictEqual((await plan([{ method: 'bitcoin', amount: 5 }, { method: 'pin_debit', amount: 'rest' }])).status, 400, 'only the methods the store takes');
  const none = await call('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 1 }], storeId: 1 }, h);
  assert.strictEqual(none.body.paymentPlan, null, 'no plan is fine');
});

test('a lot waiting on its lab result is listed on the register', async () => {
  const made = await call('POST', '/api/v1/inventory', { storeId: 1, sku: 'LAB-WAIT-1', strain: 'Lab Waiting', quantity: 40, price: 20, labResult: 'Pending' });
  assert.ok(made.status === 200 || made.status === 201, made.text);
  const list = await call('GET', '/api/v1/lots/awaiting-lab');
  assert.strictEqual(list.status, 200);
  const lot = list.body.find(x => x.sku === 'LAB-WAIT-1');
  assert.ok(lot, 'shows up in the waiting list');
  assert.strictEqual((await call('PUT', `/api/v1/inventory/${lot.id}/lab`, { result: 'Pass' })).status, 200);
  assert.ok(!(await call('GET', '/api/v1/lots/awaiting-lab')).body.some(x => x.sku === 'LAB-WAIT-1'), 'gone once it passes');
});

test('the store status says closed today when today is a closure, and open with no hours set', async () => {
  const none = await call('PUT', '/api/v1/stores/1/hours', { text: '' });
  assert.ok(none.status === 200 || none.status === 400, none.text);
  const noHours = await call('GET', '/api/v1/stores/1/status');
  assert.strictEqual(noHours.status, 200);
  assert.strictEqual(noHours.body.open, true);
  assert.strictEqual(noHours.body.reason, 'no_hours');

  const today = dateKey(new Date(), 'America/Detroit');
  const ALL_WEEK = 'Sun 00:00-23:59\nMon 00:00-23:59\nTue 00:00-23:59\nWed 00:00-23:59\nThu 00:00-23:59\nFri 00:00-23:59\nSat 00:00-23:59';
  const set = await call('PUT', '/api/v1/stores/1/hours', { text: `${ALL_WEEK}\n${today} closed` });
  assert.strictEqual(set.status, 200, set.text);
  const closed = await call('GET', '/api/v1/stores/1/status');
  assert.strictEqual(closed.body.open, false);
  assert.strictEqual(closed.body.reason, 'closed_today');
});
