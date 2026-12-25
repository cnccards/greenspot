// A card or bank payment is approved only after every check passes. A declined part never leaves a sale half-made.
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_DATA = 'on';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = require('crypto').randomBytes(32).toString('base64');
const { test, before, after } = require('node:test');
const assert = require('node:assert');

const ID_CARD = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSMITH\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
let server, base;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  await fetch(base + '/api/v1/stores/1/payment-provider', { method: 'PUT', headers: admin(), body: JSON.stringify({ provider: 'terminal' }) });
});
after(() => new Promise(resolve => server.close(resolve)));
function admin() { return { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' }; }
const post = (path, body) => fetch(base + path, { method: 'POST', headers: admin(), body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() }));
const get = path => fetch(base + path, { headers: admin() }).then(r => r.json());
const orderCount = async () => (await get('/api/v1/orders')).length;
const gelatoStock = async () => (await get('/api/v1/inventory')).find(l => l.sku === 'GE-003').quantity;

test('a card sale over the purchase limit is refused before the card is approved, and nothing is recorded', async () => {
  const before = { orders: await orderCount(), stock: await gelatoStock() };
  // A bad last four would be refused by the card check. Refusing for the limit first shows the card is never tried.
  const r = await post('/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'GE-003', grams: 99999 }], paymentMethod: 'pin_debit', payment: { last4: 'xx', pin: '1234' } });
  assert.strictEqual(r.status, 409);
  assert.match(r.body.error, /limit per transaction/);
  assert.strictEqual(await orderCount(), before.orders);
  assert.strictEqual(await gelatoStock(), before.stock);
});

test('a declined card sale records no sale and takes no stock', async () => {
  const before = { orders: await orderCount(), stock: await gelatoStock() };
  const r = await post('/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'GE-003', grams: 3.5 }], paymentMethod: 'pin_debit', payment: { approvalCode: 'x' } });
  assert.strictEqual(r.status, 402);
  assert.strictEqual(await orderCount(), before.orders);
  assert.strictEqual(await gelatoStock(), before.stock);
});

test('a split sale with a bad card approval code is refused before any part is approved, and sells nothing', async () => {
  const before = { orders: await orderCount(), stock: await gelatoStock() };
  const r = await post('/api/v1/checkout', {
    idScan: ID_CARD, items: [{ sku: 'GE-003', grams: 3.5 }],
    splits: [{ method: 'pin_debit', amount: 10, approvalCode: 'PD1234' }, { method: 'ach', amount: 'rest', approvalCode: 'x' }],
  });
  assert.strictEqual(r.status, 400);
  assert.match(r.body.error, /approval code for the ach part/);
  assert.strictEqual(await orderCount(), before.orders);
  assert.strictEqual(await gelatoStock(), before.stock);
});

test('a repeated checkout with the same key returns the sale already made, and takes no more stock', async () => {
  const key = 'tap-' + Date.now();
  const before = { orders: await orderCount(), stock: await gelatoStock() };
  const first = await post('/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'GE-003', grams: 3.5 }], paymentMethod: 'cash', idempotencyKey: key });
  const again = await post('/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'GE-003', grams: 3.5 }], paymentMethod: 'cash', idempotencyKey: key });
  assert.strictEqual(first.status, 200);
  assert.strictEqual(again.status, 200);
  assert.strictEqual(again.body.id, first.body.id);
  assert.strictEqual(again.body.duplicate, true);
  assert.strictEqual(await orderCount(), before.orders + 1);
  assert.strictEqual(await gelatoStock(), before.stock - 3.5);
});
