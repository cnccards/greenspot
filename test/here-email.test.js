const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
delete process.env.SALES_RULES_CHECK;

const { app } = require('../server');
const { setTransport } = require('../lib/mailer');

let server, base, sent, demoCookie = '';
const admin = { 'X-Admin-Token': 'test-admin-token' };
const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSMITH\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';

before(async () => {
  await new Promise(resolve => {
    server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); });
  });
  const r = await fetch(base + '/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'test-demo-password-not-real' }) });
  demoCookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => { setTransport(null); return new Promise(resolve => server.close(resolve)); });

const json = (method, path, body, headers = {}) => fetch(base + path, {
  method, headers: { 'Content-Type': 'application/json', Cookie: demoCookie, ...headers },
  body: body === undefined ? undefined : JSON.stringify(body),
}).then(async r => ({ status: r.status, body: await r.json() }));

test('the email opens the spot page, and the thank-you carries the store line', async () => {
  sent = [];
  setTransport(async m => { sent.push(m); return { sent: true }; });
  const setup = await json('POST', '/api/v1/setup', {
    setupCode: 'test-admin-token', companyName: 'Acme Cannabis', storeName: 'Downtown', state: 'NY',
    ownerName: 'Owner Person', email: 'owner@acme.example', password: 'owner-password-1',
  });
  assert.strictEqual(setup.status, 201);
  await json('PUT', '/api/v1/stores/1/rules', { ageMin: 21, onlinePurchaseLimitGrams: 84, taxRate: 0.13, source: 'https://cannabis.ny.gov/', note: 'test' }, admin);
  await json('PUT', '/api/v1/store', { thanksLine: 'Next eighth of the same thing is $5 off.' }, admin);
  await json('POST', '/api/v1/inventory', { sku: 'HERE-1', strain: 'Gelato', quantity: 200, price: 28, labResult: 'Pass', storeId: 1 }, admin);
  const reg = await json('POST', '/api/account/register', {
    name: 'Maya Chen', email: 'maya@example.com', phone: '555-0100', password: 'correct horse battery', ageConfirmed: true,
  });
  const placed = await json('POST', '/api/account/orders', { items: [{ sku: 'HERE-1', qty: 1 }], pickupType: 'curbside', storeId: 1 }, { Authorization: 'Bearer ' + reg.body.token });
  assert.strictEqual(placed.status, 201);
  assert.strictEqual(placed.body.email, 'sent');
  assert.match(sent[0].subject, /order is in/);
  assert.match(sent[0].text, /here\.html\?t=/);
  const token = sent[0].text.match(/t=([a-f0-9]{32})/)[1];

  const bad = await json('POST', '/api/here', { token, spot: 21 });
  assert.strictEqual(bad.status, 400);
  const here = await json('POST', '/api/here', { token, spot: 3 });
  assert.strictEqual(here.status, 200);
  assert.strictEqual(here.body.spot, 3);
  const again = await json('POST', '/api/here', { token, spot: 1 });
  assert.strictEqual(again.status, 409);

  const staff = await json('GET', '/api/v1/orders', undefined, admin);
  const row = staff.body.find(o => o.id === placed.body.id);
  assert.strictEqual(row.parkingSpot, 3);
  assert.ok(!JSON.stringify(row).includes(token));

  const done = await json('POST', `/api/v1/orders/${placed.body.id}/fulfil`, { paymentMethod: 'cash', idScan: ID }, admin);
  assert.strictEqual(done.status, 200, JSON.stringify(done.body));
  const thanks = sent.find(m => m.subject === 'Thanks for coming by');
  assert.ok(thanks);
  assert.match(thanks.text, /Gelato/);
  assert.match(thanks.text, /\$5 off/);
  assert.strictEqual(thanks.to, 'maya@example.com');
});
