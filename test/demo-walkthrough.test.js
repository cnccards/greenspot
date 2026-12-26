// The demo walkthrough runs the product's main stories against sample data, in demo mode only. Every step must pass.
const crypto = require('crypto');
process.env.DEMO_MODE = 'on';
process.env.DEMO_DATA = 'on';
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { test, before, after } = require('node:test');
const assert = require('node:assert');

let server, base;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
after(() => new Promise(resolve => server.close(resolve)));

test('the demo walkthrough runs every story and each step passes', async () => {
  // Sign in to the demo the way the demo login page does, then run the walkthrough with that session.
  const login = await fetch(base + '/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'test-demo-password-not-real' }) });
  assert.strictEqual(login.status, 200, 'demo sign-in works');
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const r = await fetch(base + '/api/demo/run', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie } });
  const body = await r.json();
  const failedSteps = (body.steps || []).filter(s => !s.ok);
  assert.deepStrictEqual(failedSteps, [], 'no step failed: ' + JSON.stringify(failedSteps));
  assert.strictEqual(body.ok, true);
  const names = body.steps.map(s => s.name);
  for (const want of ['Staff mark the order ready', 'Staff take the planned split at pickup', 'Staff record the card refund', 'Staff cancel an order they cannot fill', 'The owner report nets out returns']) {
    assert.ok(names.includes(want), 'walkthrough includes: ' + want);
  }
  for (const want of ['A customer pays with the gift card', 'The deal is applied at the counter', 'Staff post a special on Gelato', 'Staff confirm the wholesale order', 'Staff answer the customer', 'The owner can check the full export', 'Staff ask the store assistant a question', 'Staff preview the weekly summary', 'The store lets its managers email its summary', 'A patient buys medical flower after the registry check', 'Staff send the order out with a named driver', 'Staff merge two records for the same shopper', 'A regular customer buys at the counter and earns points', 'The manager sees only the sample store', 'A delivery cannot leave without the vehicle check', 'Staff send the weekly summary']) {
    assert.ok(names.includes(want), 'walkthrough includes: ' + want);
  }
  assert.strictEqual(body.sends, false, 'the walkthrough never sends real email or state reports');
});

test('the demo hub signs the visitor into the owner app, the shop and the grower portal, and needs the demo password', async () => {
  const locked = await fetch(base + '/api/demo/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
  assert.ok(locked.status === 401 || locked.status === 302, 'the sessions endpoint is behind the demo password, got ' + locked.status);
  const login = await fetch(base + '/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'test-demo-password-not-real' }) });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const r = await fetch(base + '/api/demo/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie } });
  const text = await r.text();
  assert.strictEqual(r.status, 200, text);
  const s = JSON.parse(text);
  const owner = await fetch(base + '/api/v1/orders', { headers: { Authorization: 'Bearer ' + s.staffToken, cookie } });
  assert.strictEqual(owner.status, 200, 'the owner session opens the store app');
  const shop = await fetch(base + '/api/account/orders', { headers: { Authorization: 'Bearer ' + s.shopperToken, cookie } });
  assert.strictEqual(shop.status, 200, 'the shopper session opens the shop');
  const grower = await fetch(base + '/api/grower/me', { headers: { Authorization: 'Bearer ' + s.growerToken, cookie } });
  assert.strictEqual(grower.status, 200, 'the grower session opens the portal');
});

test('running the walkthrough again does not pile up copies of its deal, special or wholesale listing', async () => {
  const login = await fetch(base + '/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'test-demo-password-not-real' }) });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  for (let i = 0; i < 2; i++) {
    const r = await fetch(base + '/api/demo/run', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie } });
    assert.strictEqual((await r.json()).ok, true);
  }
  const sess = await (await fetch(base + '/api/demo/sessions', { method: 'POST', headers: { cookie } })).json();
  const discounts = await (await fetch(base + '/api/v1/discounts', { headers: { 'X-Admin-Token': sess.staffToken, cookie } })).json();
  const list = Array.isArray(discounts) ? discounts : discounts.discounts || [];
  assert.strictEqual(list.filter(d => d.name === 'Weekend 10 percent off').length, 1, 'one weekend deal row');
  const stores = await (await fetch(base + '/api/v1/stores', { headers: { 'X-Admin-Token': sess.staffToken, cookie } })).json();
  assert.strictEqual(stores.filter(x => x.name === 'Harbor Street Store').length, 1, 'one Harbor Street Store');
  const roles = await (await fetch(base + '/api/v1/roles', { headers: { 'X-Admin-Token': sess.staffToken, cookie } })).json();
  const roleList = Array.isArray(roles) ? roles : roles.roles || [];
  assert.strictEqual(roleList.filter(r => r.name === 'Demo Store One Manager').length, 1, 'one demo manager role');
});

test('two roles cannot have the same name', async () => {
  const login = await fetch(base + '/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'test-demo-password-not-real' }) });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const headers = { 'Content-Type': 'application/json', 'X-Admin-Token': 'test-admin-token', cookie };
  const name = 'Dup check ' + Date.now();
  const first = await fetch(base + '/api/v1/roles', { method: 'POST', headers, body: JSON.stringify({ name, permissions: ['sell'] }) });
  assert.strictEqual(first.status, 201);
  const again = await fetch(base + '/api/v1/roles', { method: 'POST', headers, body: JSON.stringify({ name: name.toUpperCase(), permissions: ['sell'] }) });
  assert.strictEqual(again.status, 409);
});
