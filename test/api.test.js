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
const stock = async sku => (await json('GET', '/api/v1/inventory')).body.find(i => i.sku === sku).quantity;

// ---------- secrets ----------
test('encrypt/decrypt round-trips and never stores plaintext', () => {
  const token = encryptSecret('super-secret-key');
  assert.ok(!token.includes('super-secret-key'));
  assert.strictEqual(decryptSecret(token), 'super-secret-key');
});

// ---------- privacy: staff-only data ----------
test('customer phone numbers and orders are not public', async () => {
  assert.strictEqual((await json('GET', '/api/v1/customers')).status, 401);
  assert.strictEqual((await json('GET', '/api/v1/customers/1')).status, 401);
  assert.strictEqual((await json('GET', '/api/v1/orders')).status, 401);
  assert.strictEqual((await json('GET', '/api/loyalty/Alex')).status, 401);
  assert.strictEqual((await json('GET', '/api/segments')).status, 401);
  assert.strictEqual((await json('GET', '/api/v1/dashboard')).status, 401);
});

test('staff can read customers with the admin token', async () => {
  const r = await json('GET', '/api/v1/customers', undefined, admin);
  assert.strictEqual(r.status, 200);
  assert.ok(Array.isArray(r.body));
});

test('checkout requires the admin token', async () => {
  const r = await json('POST', '/api/v1/checkout', { items: ['Gelato'] });
  assert.strictEqual(r.status, 401);
});

// ---------- checkout ----------
test('checkout decrements stock by grams and totals the sale', async () => {
  const before = await stock('OG-002');
  const r = await json('POST', '/api/v1/checkout', { items: [{ sku: 'OG-002', grams: 7 }], paymentMethod: 'cash' }, admin);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.items[0].grams, 7);
  assert.strictEqual(await stock('OG-002'), before - 7);
  assert.strictEqual(r.body.taxRateVerified, false);
});

test('checkout is all-or-nothing when one line has insufficient stock', async () => {
  const beforeBD = await stock('BD-001');
  const r = await json('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 1 }, { sku: 'GE-003', grams: 99999 }], paymentMethod: 'cash' }, admin);
  assert.strictEqual(r.status, 409);
  assert.strictEqual(await stock('BD-001'), beforeBD, 'stock must not change when the sale fails');
});

test('checkout rejects unknown products and bad payment methods', async () => {
  assert.strictEqual((await json('POST', '/api/v1/checkout', { items: ['Nope'] }, admin)).status, 400);
  assert.strictEqual((await json('POST', '/api/v1/checkout', { items: ['Gelato'], paymentMethod: 'bitcoin' }, admin)).status, 400);
  assert.strictEqual((await json('POST', '/api/v1/checkout', { items: [] }, admin)).status, 400);
});

// ---------- admin auth on writes ----------
test('write endpoints reject requests without the admin token', async () => {
  assert.strictEqual((await json('POST', '/api/v1/inventory', { strain: 'X' })).status, 401);
  assert.strictEqual((await json('POST', '/api/v1/inventory', { strain: 'X' }, { 'X-Admin-Token': 'wrong' })).status, 401);
  assert.strictEqual((await json('GET', '/api/v1/settings')).status, 401);
});

// ---------- dashboard ----------
test('dashboard numbers are computed from stored sales, and demo data is labelled', async () => {
  const r = await json('GET', '/api/v1/dashboard', undefined, admin);
  assert.strictEqual(r.status, 200);
  assert.ok(r.body.kpis.transactionsToday >= 3, 'seeded demo sales should count for today');
  assert.ok(r.body.kpis.salesToday > 0);
  assert.ok(r.body.kpis.averageBasket > 0);
  assert.ok(r.body.dataNote && r.body.dataNote.toLowerCase().includes('sample'));
  assert.ok(Array.isArray(r.body.attention));
});

test('low stock shows up in the dashboard attention list', async () => {
  await json('POST', '/api/grower/lots', { strain: 'Test Low', quantity: 50, price: 9 }, admin);
  const r = await json('GET', '/api/v1/dashboard', undefined, admin);
  assert.ok(r.body.attention.some(a => a.kind === 'low_stock' && a.text.includes('Test Low')));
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
  const c = await json('POST', '/api/v1/compliance/check', { customerId: 1, items: ['a'] }, admin);
  assert.strictEqual(c.body.placeholder, true);
  const m = await json('GET', '/api/marketing/insights', undefined, admin);
  assert.ok(m.body.estimatedMonthlyLift.includes('placeholder'));
});

// ---------- lab status blocks sales and hides lots from the public list ----------
test('lots that failed lab testing cannot be sold', async () => {
  const r = await json('POST', '/api/v1/checkout', { items: ['Lemon Cherry Gelato'], paymentMethod: 'cash' }, admin);
  assert.strictEqual(r.status, 409);
  assert.ok(r.body.error.includes('not cleared for sale'));
});

test('lots still pending lab results cannot be sold', async () => {
  const r = await json('POST', '/api/v1/checkout', { items: ['Pineapple Express'], paymentMethod: 'cash' }, admin);
  assert.strictEqual(r.status, 409);
});

test('public lot list hides lots that are not lab-cleared', async () => {
  const r = await json('GET', '/api/grower/lots');
  assert.ok(!r.body.some(l => l.strain === 'Lemon Cherry Gelato'));
  assert.ok(!r.body.some(l => l.strain === 'Pineapple Express'));
  assert.ok(r.body.some(l => l.strain === 'Blue Dream'));
});

// ---------- sample data toggle ----------
test('sample data loads by default with lots, customers and sales', async () => {
  const s = await json('GET', '/api/v1/data/status', undefined, admin);
  assert.strictEqual(s.body.demoLoaded, true);
  assert.ok(s.body.demoCounts.lots >= 8);
  assert.ok(s.body.demoCounts.customers >= 6);
  assert.ok(s.body.demoCounts.orders >= 20);
});

test('removing sample data leaves real records alone, and loading it again restores it', async () => {
  // A real (non-demo) lot added by staff must survive removing the sample data.
  await json('POST', '/api/grower/lots', { strain: 'Real Lot', quantity: 300, price: 10 }, admin);

  const off = await json('PUT', '/api/v1/data/demo', { enabled: false }, admin);
  assert.strictEqual(off.body.demoLoaded, false);
  assert.strictEqual(off.body.demoCounts.lots, 0);
  const lots = (await json('GET', '/api/v1/inventory')).body;
  assert.ok(lots.some(l => l.strain === 'Real Lot'), 'real lot must remain');
  assert.ok(!lots.some(l => l.demo), 'no sample lots should remain');

  const on = await json('PUT', '/api/v1/data/demo', { enabled: true }, admin);
  assert.strictEqual(on.body.demoLoaded, true);
  assert.ok((await json('GET', '/api/v1/inventory')).body.some(l => l.strain === 'Blue Dream'));
});

test('sample data toggle rejects a missing or non-boolean value', async () => {
  const r = await json('PUT', '/api/v1/data/demo', { enabled: 'yes' }, admin);
  assert.strictEqual(r.status, 400);
});

test('sample data toggle requires the admin token', async () => {
  const r = await json('PUT', '/api/v1/data/demo', { enabled: false });
  assert.strictEqual(r.status, 401);
});

// ---------- public pickup still works ----------
test('public spot pickup still issues a spot number without staff access', async () => {
  const r = await json('POST', '/api/orders', {});
  assert.strictEqual(r.status, 200);
  assert.ok(r.body.spotNumber > 0);
});
