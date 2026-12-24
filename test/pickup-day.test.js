// One pickup, start to finish, seen from both sides: the customer places it, says they are on the way, staff mark them here,
// mark it ready, hand it over; the customer's order page moves through each step and ends as picked up.
const crypto = require('crypto');
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { setTransport } = require('../lib/mailer');

let server, base, mod, sent;
const ID_CARD = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSMITH\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
before(async () => {
  mod = require('../server');
  await new Promise(resolve => { server = mod.app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  sent = [];
  setTransport(async m => { sent.push(m); return { sent: true }; });
});
after(() => { setTransport(null); return new Promise(resolve => server.close(resolve)); });

const admin = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };
const call = async (m, p, b, h = admin) => {
  const r = await fetch(base + p, { method: m, headers: h, body: b === undefined ? undefined : JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

test('one pickup, start to finish, as the customer and as staff see it', async () => {
  await call('PUT', '/api/v1/store', { name: 'Pickup Day Store', state: 'MI' });
  const acc = { name: 'Pickup Day', email: `pd-${Math.random().toString(36).slice(2)}@example.com`, phone: '555-0199', password: 'pickup day password', ageConfirmed: true };
  const reg = await call('POST', '/api/account/register', acc, { 'Content-Type': 'application/json' });
  assert.strictEqual(reg.status, 201, reg.body && reg.body.error);
  const me = { Authorization: 'Bearer ' + reg.body.token, 'Content-Type': 'application/json' };

  const placed = await call('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 1 }], storeId: 1 }, me);
  assert.strictEqual(placed.status, 201, 'order placed: ' + JSON.stringify(placed.body));
  const id = placed.body.id;
  const spot = placed.body.spotNumber;

  const customerView = async () => (await call('GET', '/api/account/orders', undefined, me)).body.find(o => o.id === id);
  let o = await customerView();
  assert.strictEqual(o.status, 'pending');
  assert.ok(!o.onWayAt && !o.readyAt, 'nothing has happened yet');

  assert.strictEqual((await call('POST', `/api/account/orders/${id}/on-the-way`, {}, me)).status, 200);
  o = await customerView();
  assert.ok(o.onWayAt, 'the shop knows the customer is on the way');

  const here = await call('POST', '/api/orders/arrive', { spotNumber: spot });
  assert.strictEqual(here.body.success, true, 'staff mark the customer as here');
  o = await customerView();
  assert.strictEqual(o.arrived, true);

  const ready = await call('POST', `/api/v1/orders/${id}/ready`, {});
  assert.strictEqual(ready.status, 200, JSON.stringify(ready.body));
  o = await customerView();
  assert.ok(o.readyAt, 'the customer sees it is ready');

  const done = await call('POST', `/api/v1/orders/${id}/fulfil`, { paymentMethod: 'cash', idScan: ID_CARD, cashTendered: 200 });
  assert.strictEqual(done.status, 200, JSON.stringify(done.body));
  o = await customerView();
  assert.strictEqual(o.status, 'completed', 'the customer sees it as picked up');
  assert.ok(sent.some(m => m.to === acc.email && /Sale #\d+/.test(m.text)), 'the customer got the receipt by email');

  const again = await call('POST', `/api/v1/orders/${id}/fulfil`, { paymentMethod: 'cash', idScan: ID_CARD, cashTendered: 200 });
  assert.ok(again.status >= 400, 'a picked-up order cannot be handed over twice');
  assert.strictEqual((await call('POST', `/api/v1/orders/${id}/no-show`, {})).status, 409, 'and cannot be released as a no-show after pickup');
});
