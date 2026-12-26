// Store controls: each store's owner decides what its own managers may do.
const crypto = require('crypto');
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
const admin = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };
const call = async (m, p, b, headers = admin) => {
  const r = await fetch(base + p, { method: m, headers, body: b === undefined ? undefined : JSON.stringify(b) });
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch (e) { body = null; }
  return { status: r.status, text, body };
};
const login = async (perms, tag, storeIds = [1]) => {
  const role = await call('POST', '/api/v1/roles', { name: 'Controls ' + tag + ' ' + Date.now(), permissions: perms });
  assert.strictEqual(role.status, 201, role.text);
  const email = tag + '-' + Date.now() + '@example.com';
  const made = await call('POST', '/api/v1/staff', { name: 'Controls ' + tag, email, password: 'controls-pass-' + tag + '-1', roleId: role.body.id, storeIds });
  assert.strictEqual(made.status, 201, made.text);
  const res = await call('POST', '/api/v1/session/login', { email, password: 'controls-pass-' + tag + '-1' });
  return { 'Content-Type': 'application/json', Authorization: 'Bearer ' + res.body.token, 'X-Store-Id': '1' };
};

test('a cashier cannot reply to a customer support issue; a customer manager can', async () => {
  const issue = await call('POST', '/api/v1/support-issues', { storeId: 1, subject: 'Pickup question', text: 'When can I come in?' });
  assert.strictEqual(issue.status, 201, issue.text);
  const cashier = await login(['sell', 'pickup'], 'cashier');
  const refused = await call('POST', `/api/v1/support-issues/${issue.body.id}/reply`, { text: 'Any time after 4' }, cashier);
  assert.strictEqual(refused.status, 403, 'cashiers cannot reply: ' + refused.text);
  const manager = await login(['customers_edit'], 'custmgr');
  const ok = await call('POST', `/api/v1/support-issues/${issue.body.id}/reply`, { text: 'Any time after 4' }, manager);
  assert.strictEqual(ok.status, 200, ok.text);
});

test('store controls default to off and only stores_manage can change them', async () => {
  const read = await call('GET', '/api/v1/stores/1/controls');
  assert.strictEqual(read.status, 200, read.text);
  assert.strictEqual(read.body.managerCanEmailSummary, false, 'off by default');
  const manager = await login(['reports_view', 'sell'], 'ctlmgr');
  const tryChange = await call('PUT', '/api/v1/stores/1/controls', { managerCanEmailSummary: true }, manager);
  assert.strictEqual(tryChange.status, 403, 'a manager cannot change their own store controls');
  const bad = await call('PUT', '/api/v1/stores/1/controls', { managerCanEmailSummary: 'yes' });
  assert.strictEqual(bad.status, 400, bad.text);
});

test('a store manager can email one store summary only when the store allows it', async () => {
  const manager = await login(['reports_view', 'sell'], 'sumgrant');
  const q = '?storeId=1&from=2026-12-01&to=2026-12-02';
  const before = await call('POST', '/api/v1/reports/summary/email' + q, { email: 'owner@example.com' }, manager);
  assert.strictEqual(before.status, 403, 'off: ' + before.text);
  const on = await call('PUT', '/api/v1/stores/1/controls', { managerCanEmailSummary: true });
  assert.strictEqual(on.status, 200, on.text);
  const allowed = await call('POST', '/api/v1/reports/summary/email' + q, { email: 'owner@example.com' }, manager);
  assert.notStrictEqual(allowed.status, 403, 'on for this store: ' + allowed.text);
  const companyWide = await call('POST', '/api/v1/reports/summary/email?from=2026-12-01&to=2026-12-02', { email: 'owner@example.com' }, manager);
  assert.strictEqual(companyWide.status, 403, 'all stores at once still needs stores_manage');
  const audit = await call('GET', '/api/v1/compliance/records?limit=200');
  assert.ok(audit.body.items.some(i => i.kind === 'store_controls_changed'), 'the change is recorded');
  await call('PUT', '/api/v1/stores/1/controls', { managerCanEmailSummary: false });
});
