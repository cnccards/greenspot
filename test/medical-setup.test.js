const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

// Medical-only states can be set up by customers, flagged for support review, and stay closed until CS confirms rules.
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { app } = require('../server');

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

test('a customer can set up a Florida (medical-only) store; it is flagged and sales stay closed', async () => {
  const setup = await json('POST', '/api/v1/setup', {
    setupCode: 'test-admin-token', companyName: 'Medical Test Co', storeName: 'Florida Test Store',
    state: 'FL', ownerName: 'Test Owner', email: 'owner@example.com', password: 'long-enough-pass',
  });
  assert.strictEqual(setup.status, 201, JSON.stringify(setup.body));

  const cs = (await json('GET', '/api/v1/cs/overview', undefined, admin)).body;
  const store = cs.stores.find(s => s.state === 'FL');
  assert.ok(store, 'store is listed for CS');
  assert.strictEqual(store.supportReview, true, 'flagged for support review');
  assert.strictEqual(store.salesOpen, false, 'sales closed before rules are confirmed');
});

test('CS confirms the rules and the store opens for sales; the flag stays for the record', async () => {
  const cs = (await json('GET', '/api/v1/cs/overview', undefined, admin)).body;
  const store = cs.stores.find(s => s.state === 'FL');
  const r = await json('PUT', `/api/v1/stores/${store.id}/rules`, {
    ageMin: 21, onlinePurchaseLimitGrams: 113, taxRate: 0,
    source: 'https://www.law.cornell.edu/regulations/florida/Fla-Admin-Code-Ann-R-64ER22-8', note: 'License checked by CS',
  }, admin);
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.strictEqual(r.body.salesOpen, true);
});

test('a medical-only store cannot be changed to a locked state', async () => {
  const cs = (await json('GET', '/api/v1/cs/overview', undefined, admin)).body;
  const store = cs.stores.find(s => s.state === 'FL');
  const r = await json('PUT', `/api/v1/stores/${store.id}`, { state: 'WI' }, admin);
  assert.strictEqual(r.status, 400, JSON.stringify(r.body));
});
