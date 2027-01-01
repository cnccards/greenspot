const crypto = require('crypto');
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { test, before, after } = require('node:test');
const assert = require('node:assert');

let server, base, owner;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  const setup = await call('POST', '/api/v1/setup', {
    setupCode: 'test-admin-token', companyName: 'Harbor Group', storeName: 'Harbor Main', state: 'MI',
    ownerName: 'Ada Owner', email: 'ada@harbor.example', password: 'harbor-owner-pass-1',
  });
  assert.strictEqual(setup.status, 201, setup.text);
  owner = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + setup.body.token };
});
after(() => new Promise(resolve => server.close(resolve)));

const call = async (m, p, b, headers = { 'Content-Type': 'application/json', 'X-Admin-Token': 'test-admin-token' }) => {
  const r = await fetch(base + p, { method: m, headers, body: b === undefined ? undefined : JSON.stringify(b) });
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch (e) { body = null; }
  return { status: r.status, text, body };
};

test('an owner can see sign-ins, end another one, and cannot end the one they are using', async () => {
  const again = await call('POST', '/api/v1/session/login', { email: 'ada@harbor.example', password: 'harbor-owner-pass-1' });
  assert.strictEqual(again.status, 200, again.text);
  const list = await call('GET', '/api/v1/security/sessions', undefined, owner);
  assert.strictEqual(list.status, 200, list.text);
  assert.ok(list.body.sessions.length >= 2);
  assert.ok(list.body.sessions.some(s => s.current && s.email === 'ada@harbor.example'));
  assert.ok(list.body.sessions.every(s => !('tokenHash' in s)));
  const current = list.body.sessions.find(s => s.current);
  const other = list.body.sessions.find(s => !s.current);
  const self = await call('DELETE', '/api/v1/security/sessions/' + current.id, undefined, owner);
  assert.strictEqual(self.status, 409, self.text);
  const ended = await call('DELETE', '/api/v1/security/sessions/' + other.id, undefined, owner);
  assert.strictEqual(ended.status, 200, ended.text);
});

test('a password rule blocks a new login that does not meet it', async () => {
  const set = await call('PUT', '/api/v1/company/security', { minLength: 12, requireMix: true }, owner);
  assert.strictEqual(set.status, 200, set.text);
  const weak = await call('POST', '/api/v1/staff', { name: 'Weak Cashier', email: 'weak@harbor.example', password: 'password1', roleId: 'cashier' }, owner);
  assert.strictEqual(weak.status, 400, weak.text);
  const strong = await call('POST', '/api/v1/staff', { name: 'Strong Cashier', email: 'strong@harbor.example', password: 'harbor-cashier-1', roleId: 'cashier' }, owner);
  assert.strictEqual(strong.status, 201, strong.text);
  const changes = await call('GET', '/api/v1/access-changes', undefined, owner);
  assert.ok(changes.body.changes.some(c => c.path === '/api/v1/staff' && c.by === 'Ada Owner'));
});

test('stores can be added together, and a blocked state adds none of them', async () => {
  const bad = await call('POST', '/api/v1/stores/batch', { stores: [{ name: 'Blocked Shop', state: 'WI' }, { name: 'Should Not Exist', state: 'MI' }] }, owner);
  assert.strictEqual(bad.status, 400, bad.text);
  const ok = await call('POST', '/api/v1/stores/batch', { stores: [{ name: 'Harbor North', state: 'MI', address: '1 North St' }, { name: 'Harbor South', state: 'MI' }] }, owner);
  assert.strictEqual(ok.status, 201, ok.text);
  assert.strictEqual(ok.body.stores.length, 2);
  const names = (await call('GET', '/api/v1/stores', undefined, owner)).body.map(s => s.name);
  assert.ok(names.includes('Harbor North'));
  assert.ok(!names.includes('Should Not Exist'));
});

test('launch checks do not claim a review or a database that is not there', async () => {
  const checks = await call('GET', '/api/v1/launch/checks', undefined, owner);
  assert.strictEqual(checks.status, 200, checks.text);
  assert.strictEqual(checks.body.onThisCopy.find(c => c.id === 'database').done, false);
  assert.ok(checks.body.beforeAContract.some(c => /SOC 2/.test(c.need)));
});
