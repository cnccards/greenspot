// Pickup updates: the customer says they are on the way, and staff say the order is ready (which emails the customer).
const crypto = require('crypto');
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { setTransport } = require('../lib/mailer');

let server, base, sent;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  sent = [];
  setTransport(async m => { sent.push(m); return { sent: true }; });
});
after(() => { setTransport(null); return new Promise(resolve => server.close(resolve)); });

const admin = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };
const call = async (m, p, b, headers = admin) => {
  const r = await fetch(base + p, { method: m, headers, body: b === undefined || b === null ? undefined : JSON.stringify(b) });
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch (e) { body = null; }
  return { status: r.status, text, body };
};
const shopper = async () => {
  const acc = { name: 'Pickup Tester', email: `ready-${Math.random().toString(36).slice(2)}@example.com`, phone: '555-0144', password: 'correct horse battery', ageConfirmed: true };
  const reg = await call('POST', '/api/account/register', acc, { 'Content-Type': 'application/json' });
  assert.strictEqual(reg.status, 201, reg.text);
  return { acc: acc.email, headers: { Authorization: 'Bearer ' + reg.body.token, 'Content-Type': 'application/json' } };
};
const order = (h) => call('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 1 }], storeId: 1 }, h);

test('the customer can say they are on the way once, and only for pickup', async () => {
  await call('PUT', '/api/v1/store', { name: 'Ready Test Store', state: 'MI' });
  const a = await shopper(), other = await shopper();
  const o = await order(a.headers);
  assert.strictEqual(o.status, 201, o.text);
  assert.notStrictEqual(o.body.fulfilment, 'delivery', 'this order is for pickup');

  const wrongPerson = await call('POST', `/api/account/orders/${o.body.id}/on-the-way`, {}, other.headers);
  assert.strictEqual(wrongPerson.status, 404, 'another shopper cannot tell the shop about this order');

  const went = await call('POST', `/api/account/orders/${o.body.id}/on-the-way`, {}, a.headers);
  assert.strictEqual(went.status, 200, went.text);
  assert.ok(went.body.onWayAt, 'the time is recorded');
  assert.strictEqual((await call('POST', `/api/account/orders/${o.body.id}/on-the-way`, {}, a.headers)).status, 409, 'only once');

  const mine = await call('GET', '/api/account/orders', null, a.headers);
  assert.ok(mine.body.find(x => x.id === o.body.id).onWayAt, 'the order list shows it');
});

test('staff can mark an order ready, the customer is emailed once, and a cancelled order cannot be marked ready', async () => {
  const a = await shopper();
  const o = await order(a.headers);
  const before = sent.length;
  const ready = await call('POST', `/api/v1/orders/${o.body.id}/ready`, {});
  assert.strictEqual(ready.status, 200, ready.text);
  assert.ok(ready.body.readyAt, 'ready time is recorded');
  assert.strictEqual(ready.body.emailed, true);
  const mail = sent.slice(before).find(m => m.to === a.acc);
  assert.ok(mail, 'an email went to the customer');
  assert.match(mail.subject, /ready/i);
  assert.strictEqual((await call('POST', `/api/v1/orders/${o.body.id}/ready`, {})).status, 409, 'not twice');

  const mine = await call('GET', '/api/account/orders', null, a.headers);
  assert.ok(mine.body.find(x => x.id === o.body.id).readyAt, 'the order page shows it as ready');

  const c = await order(a.headers);
  assert.strictEqual((await call('POST', `/api/account/orders/${c.body.id}/cancel`, {}, a.headers)).status, 200);
  assert.strictEqual((await call('POST', `/api/v1/orders/${c.body.id}/ready`, {})).status, 409, 'a cancelled order cannot be ready');
});

test('a ready call needs staff pickup permission, so a customer cannot make one', async () => {
  const a = await shopper();
  const o = await order(a.headers);
  const asCustomer = await call('POST', `/api/v1/orders/${o.body.id}/ready`, {}, a.headers);
  assert.strictEqual(asCustomer.status, 401, 'a customer login is not staff');
});
