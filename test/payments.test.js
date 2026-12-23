const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { providerAllows, chooseError, takeTerminalPayment, listProviders } = require('../lib/payments');

process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

test('a cash-only store refuses card and bank, and a terminal store takes them', () => {
  assert.strictEqual(providerAllows({ paymentProvider: 'cash' }, 'pin_debit'), false);
  assert.strictEqual(providerAllows({ paymentProvider: 'cash' }, 'cash'), true);
  assert.strictEqual(providerAllows({ paymentProvider: 'terminal' }, 'pin_debit'), true);
  assert.strictEqual(providerAllows({ paymentProvider: 'terminal' }, 'ach'), true);
  assert.strictEqual(providerAllows({}, 'pin_debit'), true, 'stores with no provider keep the existing behaviour');
});

test('test payments are refused outside the demo site, and unknown providers are refused', () => {
  assert.ok(chooseError('sandbox', { demo: false }));
  assert.strictEqual(chooseError('sandbox', { demo: true }), null);
  assert.ok(chooseError('bitcoin', { demo: true }));
  assert.strictEqual(chooseError('terminal', { demo: false }), null);
  const list = listProviders({ demo: false });
  assert.strictEqual(list.find(p => p.id === 'sandbox').available, false);
});

test('a terminal sale keeps only the approval code, never a bank account or PIN', () => {
  assert.strictEqual(takeTerminalPayment({ method: 'pin_debit', payment: {} }).ok, false);
  const ok = takeTerminalPayment({ method: 'ach', payment: { approvalCode: 'ab12cd', account: '123456789', pin: '1234' } });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.ref, 'AB12CD');
  assert.ok(!JSON.stringify(ok).includes('123456789'));
  assert.ok(!JSON.stringify(ok).includes('1234'));
});

let server, base;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
after(() => new Promise(resolve => server.close(resolve)));
const h = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };

test('a store chooses its payment provider through the API, and sandbox is refused on a live site', async () => {
  const st = await (await fetch(base + '/api/v1/stores', { method: 'POST', headers: h, body: JSON.stringify({ name: 'Provider shop', state: 'MI' }) })).json();
  const list = await (await fetch(base + '/api/v1/payment-providers', { headers: h })).json();
  assert.ok(list.some(p => p.id === 'terminal'));
  const ok = await fetch(base + `/api/v1/stores/${st.id}/payment-provider`, { method: 'PUT', headers: h, body: JSON.stringify({ provider: 'terminal' }) });
  assert.strictEqual(ok.status, 200);
  const sandbox = await fetch(base + `/api/v1/stores/${st.id}/payment-provider`, { method: 'PUT', headers: h, body: JSON.stringify({ provider: 'sandbox' }) });
  assert.strictEqual(sandbox.status, 400);
  const all = await (await fetch(base + '/api/v1/stores', { headers: h })).json();
  assert.strictEqual(all.find(x => x.id === st.id).paymentProvider, 'terminal');
  const anon = await fetch(base + `/api/v1/stores/${st.id}/payment-provider`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: 'cash' }) });
  assert.strictEqual(anon.status, 401);
});
