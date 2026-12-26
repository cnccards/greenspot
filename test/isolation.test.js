// Store data stays in its own store. A record with no store belongs to the first store, never to every store.
const crypto = require('crypto');
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { test, before, after } = require('node:test');
const assert = require('node:assert');

let server, base;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
after(() => new Promise(resolve => server.close(resolve)));
const admin = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };
const call = async (m, p, b, headers = admin) => {
  const r = await fetch(base + p, { method: m, headers, body: b === undefined ? undefined : JSON.stringify(b) });
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch (e) { body = null; }
  return { status: r.status, text, body };
};

test('a customer of one store is not in another store\'s assistant or suggestions', async () => {
  await call('PUT', '/api/v1/store', { name: 'Store One', state: 'MI' });
  const made = await call('POST', '/api/v1/stores', { name: 'Store Two', state: 'MI' });
  assert.strictEqual(made.status, 201, made.text);
  const two = made.body.id;
  const reg = await call('POST', '/api/account/register', { name: 'Only Store One', email: `iso-${Math.random().toString(36).slice(2)}@example.com`, phone: '555-0199', password: 'correct horse battery', ageConfirmed: true }, { 'Content-Type': 'application/json' });
  assert.strictEqual(reg.status, 201, reg.text);
  const placed = await call('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 1 }], storeId: 1 }, { Authorization: 'Bearer ' + reg.body.token, 'Content-Type': 'application/json' });
  assert.strictEqual(placed.status, 201, placed.text);

  const inTwo = await call('GET', `/api/v1/ai/suggestions?storeId=${two}`);
  assert.strictEqual(inTwo.status, 200, inTwo.text);
  assert.ok(!inTwo.text.includes('Only Store One'), 'store two does not see store one customer names');
  const oneOrders = await call('GET', '/api/v1/orders');
  assert.ok(oneOrders.body.some(o => o.storeId === 1), 'store one orders are still visible to store one');
});

test('a gift card belongs to the store that sold it, and another store cannot look it up', async () => {
  await call('PUT', '/api/v1/store', { name: 'Store One', state: 'MI' });
  const made = await call('POST', '/api/v1/stores', { name: 'Store Gift Two', state: 'MI' });
  assert.strictEqual(made.status, 201, made.text);
  const two = made.body.id;
  const card = await call('POST', '/api/v1/gift-cards', { amount: 20, storeId: 1 });
  assert.strictEqual(card.status, 201, card.text);
  const mine = await call('GET', `/api/v1/gift-cards/${card.body.code}?storeId=1`);
  assert.strictEqual(mine.status, 200, 'the selling store can look the card up');
  const other = await call('GET', `/api/v1/gift-cards/${card.body.code}?storeId=${two}`);
  assert.strictEqual(other.status, 404, 'another store gets no information about the card');
  assert.ok(!other.text.includes(String(card.body.balance)), 'the balance is not in the refusal');
});
