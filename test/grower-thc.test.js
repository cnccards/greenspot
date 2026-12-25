// A store can enter THC when it accepts a grower's lot. The value must be 0 to 100; left blank, the lot has no THC.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.FILE_STORE = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { app } = require('../server');
let server, base;
before(async () => {
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
after(() => new Promise(resolve => server.close(resolve)));
const admin = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };
const json = (method, path, body, extra = {}) => fetch(base + path, {
  method, headers: { 'Content-Type': 'application/json', ...extra }, body: body === undefined ? undefined : JSON.stringify(body),
}).then(async r => ({ status: r.status, body: await r.json().catch(() => null) }));

// A store to receive the lots (the grower offers go to the first store).
async function ensureStore() {
  const made = await json('POST', '/api/v1/stores', { name: 'THC Store', state: 'MI' }, admin);
  return made;
}

async function growerToken(name, email) {
  const g = await json('POST', '/api/v1/growers', { name }, admin);
  await json('PUT', `/api/v1/growers/${g.body.id}/approve`, {}, admin);
  const inv = await json('POST', `/api/v1/growers/${g.body.id}/invite`, {}, admin);
  const act = await json('POST', '/api/grower/activate', { email, code: inv.body.code, password: 'north-pass-123' });
  assert.strictEqual(act.status, 201);
  return act.body.token;
}

test('accepting a lot records its THC, and refuses a value outside 0 to 100', async () => {
  await ensureStore();
  const auth = { Authorization: 'Bearer ' + await growerToken('THC Farm', 'thc@farm.example') };
  const first = await json('POST', '/api/grower/offers', { strain: 'Gelato', quantity: 200, price: 12 }, auth);
  assert.strictEqual(first.status, 201);
  const bad = await json('POST', `/api/v1/grower/offers/${first.body.id}/accept`, { thc: 150 }, admin);
  assert.strictEqual(bad.status, 400);
  const ok = await json('POST', `/api/v1/grower/offers/${first.body.id}/accept`, { thc: 26.4 }, admin);
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.body.lot.thc, 26.4);
});

test('a lot accepted with no THC has no THC value, not a placeholder', async () => {
  const auth = { Authorization: 'Bearer ' + await growerToken('Blank Farm', 'blank@farm.example') };
  const made = await json('POST', '/api/grower/offers', { strain: 'Sour Diesel', quantity: 100, price: 10 }, auth);
  const acc = await json('POST', `/api/v1/grower/offers/${made.body.id}/accept`, {}, admin);
  assert.strictEqual(acc.status, 200);
  assert.strictEqual(acc.body.lot.thc, null);
});
