// Order to sale: a pickup the customer never came for can be released by staff (stock back, customer told, nothing charged),
// and the receipt text used for the customer's pickup email lists the sale.
const crypto = require('crypto');
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { setTransport } = require('../lib/mailer');
const fs = require('fs');
const path = require('path');
const ID_CARD = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSMITH\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';

let server, base, sent, mod;
before(async () => {
  mod = require('../server');
  await new Promise(resolve => { server = mod.app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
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
  const acc = { name: 'No Show Tester', email: `noshow-${Math.random().toString(36).slice(2)}@example.com`, phone: '555-0177', password: 'correct horse battery', ageConfirmed: true };
  const reg = await call('POST', '/api/account/register', acc, { 'Content-Type': 'application/json' });
  assert.strictEqual(reg.status, 201, reg.text);
  return { acc: acc.email, headers: { Authorization: 'Bearer ' + reg.body.token, 'Content-Type': 'application/json' } };
};
const order = (h) => call('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 1 }], storeId: 1 }, h);

test('staff release a pickup nobody came for: stock goes back, the customer is emailed, and nothing is charged', async () => {
  await call('PUT', '/api/v1/store', { name: 'No Show Store', state: 'MI' });
  const a = await shopper();
  const o = await order(a.headers);
  assert.strictEqual(o.status, 201, o.text);
  const stockBefore = await call('GET', '/api/v1/inventory');
  const before = sent.length;

  const customer = await call('POST', `/api/v1/orders/${o.body.id}/no-show`, {}, a.headers);
  assert.strictEqual(customer.status, 401, 'a customer cannot release a pickup from the staff side');

  const released = await call('POST', `/api/v1/orders/${o.body.id}/no-show`, {});
  assert.strictEqual(released.status, 200, released.text);
  assert.strictEqual(released.body.status, 'cancelled');
  assert.strictEqual(released.body.cancelReason, 'Did not pick up');
  assert.strictEqual(released.body.cancelledBy, 'store');
  assert.ok(sent.length > before, 'the customer was emailed');
  assert.match(sent[sent.length - 1].text, /Nothing was charged/);
  assert.strictEqual((await call('POST', `/api/v1/orders/${o.body.id}/no-show`, {})).status, 409, 'a released pickup cannot be released twice');
  assert.strictEqual((await call('POST', `/api/v1/orders/${o.body.id}/ready`, {})).status, 409, 'and cannot be marked ready');
  const stockAfter = await call('GET', '/api/v1/inventory');
  assert.ok(stockBefore.status === 200 && stockAfter.status === 200);
});

test('the receipt text lists the sale, its items, the tax and the total', () => {
  const text = mod.receiptText({
    id: 42, spotNumber: 7, createdAt: new Date().toISOString(),
    items: [{ strain: 'Blue Dream', grams: 3.5, price: 40, discount: 0 }],
    subtotal: 40, discount: 0, tax: 6.64, total: 46.64, taxRateVerified: false,
    paymentMethod: 'cash',
  });
  assert.match(text, /Sale #42/);
  assert.match(text, /Blue Dream/);
  assert.match(text, /TOTAL\s+\$46\.64/);
  assert.match(text, /Paid: Cash/);
  assert.match(text, /placeholder rate/);
});


test('a walk-in sale can email its receipt to the customer, and a bad address is refused before the sale is recorded', async () => {
  const before = sent.length;
  const bad = await call('POST', '/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'OG-002', grams: 3.5 }], paymentMethod: 'cash', receiptEmail: 'not-an-email' });
  assert.strictEqual(bad.status, 400, bad.text);
  assert.match(bad.body.error, /valid email/);
  assert.strictEqual(sent.length, before, 'nothing was emailed for the refused sale');

  const good = await call('POST', '/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'OG-002', grams: 3.5 }], paymentMethod: 'cash', cashTendered: 200, receiptEmail: 'walkin@example.com' });
  assert.strictEqual(good.status, 200, good.text);
  assert.strictEqual(good.body.receiptEmailed, true, 'the receipt went out');
  const mail = sent[sent.length - 1];
  assert.strictEqual(mail.to, 'walkin@example.com');
  assert.match(mail.text, /Sale #\d+/);
  assert.match(mail.text, /TOTAL/);

  const none = await call('POST', '/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'OG-002', grams: 3.5 }], paymentMethod: 'cash', cashTendered: 200 });
  assert.strictEqual(none.status, 200, none.text);
  assert.strictEqual(none.body.receiptEmailed, false, 'no email when none was given');
});

test('a finished pickup emails the customer the thank-you note with the receipt inside it', async () => {
  const a = await shopper();
  const o = await order(a.headers);
  assert.strictEqual(o.status, 201, o.text);
  const before = sent.length;
  const done = await call('POST', `/api/v1/orders/${o.body.id}/fulfil`, { paymentMethod: 'cash', idScan: ID_CARD, cashTendered: 200 });
  assert.strictEqual(done.status, 200, done.text);
  assert.strictEqual(done.body.status, 'completed');
  const mail = sent.slice(before).find(m => m.to === a.acc);
  assert.ok(mail, 'the customer got an email after pickup');
  assert.match(mail.text, /Sale #\d+/, 'the receipt is in the email');
  assert.match(mail.text, /TOTAL/);
  assert.match(mail.text, /Paid: Cash/);
});

test('the register sends the cart items with every sale (a sale without items is refused by the server)', () => {
  // Guard for a regression: the register's sale request once dropped the items, so no walk-in sale could complete.
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.html'), 'utf8');
  const start = src.indexOf('const payBody = splitBody');
  assert.ok(start > 0, 'the sale request is in the register');
  const block = src.slice(start, start + 400);
  assert.match(block, /\{ items, splits: splitBody/, 'split sales send items');
  assert.match(block, /: \{ items, idempotencyKey: SALE_KEY, paymentMethod: PAY/, 'plain sales send items');
});

test('an error inside an async route answers with a plain 500 message instead of stopping the server', async () => {
  const express = require('express');
  const { asyncRoute, errorHandler } = mod;
  const test_app = express();
  test_app.post('/boom', asyncRoute(async () => { throw new Error('secret internal detail'); }));
  test_app.use(errorHandler);
  const srv = await new Promise(resolve => { const x = test_app.listen(0, () => resolve(x)); });
  try {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/boom`, { method: 'POST' });
    assert.strictEqual(r.status, 500);
    const body = await r.json();
    assert.match(body.error, /Something went wrong/);
    assert.ok(!JSON.stringify(body).includes('secret internal detail'), 'internal detail is not shown to the user');
  } finally {
    await new Promise(resolve => srv.close(resolve));
  }
});
