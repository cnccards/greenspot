// A login for one store reads and edits only its own store profile, rules and compliance counts.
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

test('a store manager reads only their own store profile and cannot change store profiles', async () => {
  assert.strictEqual((await call('PUT', '/api/v1/store', { name: 'Store One Original', state: 'MI' })).status, 200);
  const made = await call('POST', '/api/v1/stores', { name: 'Store Two', state: 'MI' });
  assert.strictEqual(made.status, 201, made.text);
  const two = made.body.id;
  const pw = 'two-manager-pass-1';
  const staff = await call('POST', '/api/v1/staff', { name: 'Two Manager', email: 'two-mgr@example.com', password: pw, role: 'manager', storeIds: [two] });
  assert.strictEqual(staff.status, 201, staff.text);
  const login = await call('POST', '/api/v1/session/login', { email: 'two-mgr@example.com', password: pw }, { 'Content-Type': 'application/json' });
  assert.strictEqual(login.status, 200, login.text);
  const t = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };

  const read = await call('GET', '/api/v1/store', undefined, t);
  assert.strictEqual(read.status, 200, read.text);
  assert.ok(!read.text.includes('Store One Original'), 'store two login must not see store one profile');
  assert.strictEqual(read.body.profile.name, 'Store Two');

  // Changing a store profile is an owner permission (stores_manage). A manager is refused.
  const edit = await call('PUT', '/api/v1/store', { name: 'Store Two Renamed', state: 'MI' }, t);
  assert.strictEqual(edit.status, 403, edit.text);

  // The owner can edit store two by naming it; store one stays as it was.
  const ownerEdit = await call('PUT', `/api/v1/store?storeId=${two}`, { name: 'Store Two Renamed', state: 'MI' });
  assert.strictEqual(ownerEdit.status, 200, ownerEdit.text);
  assert.strictEqual(ownerEdit.body.profile.name, 'Store Two Renamed');
  const oneAfter = await call('GET', '/api/v1/store', undefined, admin);
  assert.strictEqual(oneAfter.body.profile.name, 'Store One Original', 'store one profile must not be changed by store two edits');
});
