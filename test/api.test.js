const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

// Configure env before loading the server.
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { app } = require('../server');
const { encryptSecret, decryptSecret } = require('../lib/secrets');

let server, base;
before(() => new Promise(resolve => {
  server = app.listen(0, () => {
    base = `http://127.0.0.1:${server.address().port}`;
    resolve();
  });
}));
after(() => new Promise(resolve => server.close(resolve)));

const json = (method, path, body, headers = {}) => fetch(base + path, {
  method,
  headers: { 'Content-Type': 'application/json', ...headers },
  body: body === undefined ? undefined : JSON.stringify(body),
}).then(async r => ({ status: r.status, body: await r.json() }));

const admin = { 'X-Admin-Token': 'test-admin-token' };

// ---------- secrets ----------
test('encrypt/decrypt round-trips and never stores plaintext', () => {
  const token = encryptSecret('super-secret-key');
  assert.ok(!token.includes('super-secret-key'));
  assert.strictEqual(decryptSecret(token), 'super-secret-key');
});

// ---------- checkout ----------
test('checkout decrements stock by grams and totals the sale', async () => {
  const before = (await json('GET', '/api/v1/inventory')).body.find(i => i.sku === 'OG-002').quantity;
  const r = await json('POST', '/api/v1/checkout', { items: [{ sku: 'OG-002', grams: 7 }], paymentMethod: 'cash' });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.items[0].grams, 7);
  const after = (await json('GET', '/api/v1/inventory')).body.find(i => i.sku === 'OG-002').quantity;
  assert.strictEqual(after, before - 7);
  assert.strictEqual(r.body.taxRateVerified, false);
});

test('checkout is all-or-nothing when one line has insufficient stock', async () => {
  const beforeBD = (await json('GET', '/api/v1/inventory')).body.find(i => i.sku === 'BD-001').quantity;
  const r = await json('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 1 }, { sku: 'GE-003', grams: 99999 }], paymentMethod: 'cash' });
  assert.strictEqual(r.status, 409);
  const afterBD = (await json('GET', '/api/v1/inventory')).body.find(i => i.sku === 'BD-001').quantity;
  assert.strictEqual(afterBD, beforeBD, 'stock must not change when the sale fails');
});

test('checkout rejects unknown products and bad payment methods', async () => {
  assert.strictEqual((await json('POST', '/api/v1/checkout', { items: ['Nope'] })).status, 400);
  assert.strictEqual((await json('POST', '/api/v1/checkout', { items: ['Gelato'], paymentMethod: 'bitcoin' })).status, 400);
  assert.strictEqual((await json('POST', '/api/v1/checkout', { items: [] })).status, 400);
});

// ---------- admin auth ----------
test('write endpoints reject requests without the admin token', async () => {
  assert.strictEqual((await json('POST', '/api/v1/inventory', { strain: 'X' })).status, 401);
  assert.strictEqual((await json('POST', '/api/v1/inventory', { strain: 'X' }, { 'X-Admin-Token': 'wrong' })).status, 401);
  assert.strictEqual((await json('GET', '/api/v1/settings')).status, 401);
});

// ---------- settings ----------
test('settings save encrypts the key, returns only the masked value, and never claims "connected"', async () => {
  const r = await json('PUT', '/api/v1/settings/traceability', { system: 'metrc', apiKey: 'METRC-SANDBOX-ABCD1234' }, admin);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.keyMasked, '****1234');
  assert.strictEqual(r.body.status, 'saved_unverified');
  assert.ok(!JSON.stringify(r.body).includes('METRC-SANDBOX'), 'full key must not be returned');

  const list = await json('GET', '/api/v1/settings', undefined, admin);
  assert.ok(!JSON.stringify(list.body).includes('METRC-SANDBOX'), 'full key must not be listed');
});

test('test connection is honest: key saved but no live adapter yet', async () => {
  const r = await json('POST', '/api/v1/settings/traceability/test', undefined, admin);
  assert.strictEqual(r.body.status, 'adapter_not_implemented');
});

test('saving with an empty apiKey clears the key; a missing key reports missing_key', async () => {
  const r = await json('PUT', '/api/v1/settings/payments', { provider: 'plaid', apiKey: '' }, admin);
  assert.strictEqual(r.body.status, 'missing_key');
  assert.strictEqual(r.body.keyMasked, null);
});

test('settings reject values outside the allowed list', async () => {
  const r = await json('PUT', '/api/v1/settings/payments', { provider: 'venmo' }, admin);
  assert.strictEqual(r.status, 400);
});

test('hardware preferences save without an API key', async () => {
  const r = await json('PUT', '/api/v1/settings/hardware', { scanner: 'usb_bluetooth', printer: 'none' }, admin);
  assert.strictEqual(r.body.status, 'preferences_saved');
});

test('saving a key fails safely when SETTINGS_ENCRYPTION_KEY is missing', async () => {
  const saved = process.env.SETTINGS_ENCRYPTION_KEY;
  delete process.env.SETTINGS_ENCRYPTION_KEY;
  try {
    const r = await json('PUT', '/api/v1/settings/delivery', { provider: 'onfleet', apiKey: 'ONFLEET-XYZ9' }, admin);
    assert.strictEqual(r.status, 503);
  } finally {
    process.env.SETTINGS_ENCRYPTION_KEY = saved;
  }
});

// ---------- placeholders are labelled ----------
test('compliance and marketing responses are labelled as placeholders', async () => {
  const c = await json('POST', '/api/v1/compliance/check', { customerId: 1, items: ['a'] });
  assert.strictEqual(c.body.placeholder, true);
  const m = await json('GET', '/api/marketing/insights');
  assert.ok(m.body.estimatedMonthlyLift.includes('placeholder'));
});
