// A new store shows exactly what it still needs before its first sale, and a store the staff member cannot see does not show at all.
const crypto = require('crypto');
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.FILE_STORE = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
delete process.env.SALES_RULES_CHECK; // the real rule: no sales until Green Spot confirms the rules
const { test, before, after } = require('node:test');
const assert = require('node:assert');

let server, base;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
after(() => new Promise(resolve => server.close(resolve)));

const admin = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };
const json = async (m, p, b, h = admin) => {
  const r = await fetch(base + p, { method: m, headers: h, body: b === undefined ? undefined : JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

test('a new store lists what it still needs before a first sale', async () => {
  const made = await json('POST', '/api/v1/stores', { name: 'Readiness Store', state: 'MI' });
  const id = made.body.id;
  const r = await json('GET', `/api/v1/stores/${id}/readiness`);
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.strictEqual(r.body.ready, false, 'a new store is not ready to sell');
  const byKey = Object.fromEntries(r.body.items.map(i => [i.key, i]));
  assert.strictEqual(byKey.profile.done, true, 'name and state are in');
  assert.strictEqual(byKey.hours.done, false, 'hours are still missing');
  assert.strictEqual(byKey.rules.done, false, 'rules are not confirmed by Green Spot yet');
  assert.strictEqual(byKey.stock.done, false, 'no passed stock yet');
  assert.match(byKey.rules.where, /Green Spot/);
  assert.ok(r.body.items.every(i => typeof i.label === 'string' && typeof i.where === 'string'), 'every step says where to go');
});

test('a staff member limited to one store cannot read another store\'s readiness', async () => {
  const made = await json('POST', '/api/v1/stores', { name: 'Private Store', state: 'MI' });
  const other = await json('POST', '/api/v1/stores', { name: 'Mine Store', state: 'MI' });
  const email = `ready-${Math.random().toString(36).slice(2)}@example.com`;
  await json('POST', '/api/v1/staff', { name: 'Ready Cashier', email, password: 'ready-password-1', role: 'cashier', storeIds: [other.body.id] });
  const login = await json('POST', '/api/v1/session/login', { email, password: 'ready-password-1' });
  const mine = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };
  assert.strictEqual((await json('GET', `/api/v1/stores/${made.body.id}/readiness`, undefined, mine)).status, 404);
  assert.strictEqual((await json('GET', `/api/v1/stores/${other.body.id}/readiness`, undefined, mine)).status, 200);
});
