const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { ask, reorderDraft, campaignDraft } = require('../lib/assistant');

process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const now = new Date('2026-12-23T15:00:00Z');
const ago = days => new Date(now.getTime() - days * 86400000).toISOString();
const stock = [
  { id: 1, sku: 'G-1', strain: 'Gelato', quantity: 100, price: 40, labResult: 'Pass', menuCategory: 'Flower' },
  { id: 2, sku: 'B-1', strain: 'Blue Dream', quantity: 900, price: 35, labResult: 'Pass' },
  { id: 3, sku: 'H-1', strain: 'Held Haze', quantity: 50, price: 30, labResult: 'Pending' },
];
const orders = [
  { id: 1, status: 'completed', createdAt: now.toISOString(), subtotal: 60, items: [{ sku: 'G-1', strain: 'Gelato', grams: 7 }] },
  { id: 2, status: 'completed', createdAt: ago(3), subtotal: 40, items: [{ sku: 'G-1', strain: 'Gelato', grams: 3.5 }, { sku: 'B-1', strain: 'Blue Dream', grams: 3.5 }] },
  { id: 3, status: 'completed', createdAt: ago(60), subtotal: 99, items: [{ sku: 'B-1', strain: 'Blue Dream', grams: 500 }] },
  { id: 4, status: 'cancelled', createdAt: now.toISOString(), subtotal: 500, items: [{ sku: 'B-1', strain: 'Blue Dream', grams: 5 }] },
];
const base = { stock, orders, now, store: { deals: [{ title: 'x', detail: 'y' }] } };

test('the top sellers answer counts only completed sales in the last 30 days', () => {
  const r = ask({ ...base, question: 'What sold best?' });
  assert.deepStrictEqual(r.lines, ['Gelato: 10.5 g sold', 'Blue Dream: 3.5 g sold']);
});

test('sales today counts only completed sales from today', () => {
  const r = ask({ ...base, question: 'How many sales today?' });
  assert.ok(r.answer.startsWith('1 completed sale(s) today, $60.00'));
});

test('the reorder draft lists only lots that need grams, and says it was not sent', () => {
  const lowStock = [...stock, { id: 4, sku: 'L-1', strain: 'Low Lot', quantity: 5, price: 20, labResult: 'Pass' }];
  const lowOrders = [...orders, { id: 5, status: 'completed', createdAt: ago(2), subtotal: 20, items: [{ sku: 'L-1', strain: 'Low Lot', grams: 14 }] }];
  const d = reorderDraft({ stock: lowStock, orders: lowOrders, now });
  assert.ok(d.lines.some(l => l.startsWith('Low Lot (L-1): order')));
  assert.ok(!d.lines.some(l => l.startsWith('Gelato')));
  assert.ok(!d.lines.some(l => l.startsWith('Held Haze')));
  assert.ok(d.text.includes('not sent to anyone'));
  const r = ask({ ...base, stock: lowStock, orders: lowOrders, question: 'Draft a reorder' });
  assert.strictEqual(r.draft, d.text);
});

test('the lab question lists held lots', () => {
  const r = ask({ ...base, question: 'Which lots are on hold for the lab?' });
  assert.deepStrictEqual(r.lines, ['Held Haze: lab result Pending']);
});

test('the menu question counts menu products and names those without a category', () => {
  const r = ask({ ...base, question: 'What is on the menu?' });
  assert.ok(r.answer.startsWith('2 product(s) are on the public menu. 1 still need'));
  assert.deepStrictEqual(r.lines, ['Blue Dream: no shop category yet']);
});

test('an unknown question gets the list of things it can answer', () => {
  const r = ask({ ...base, question: 'tell me a joke' });
  assert.ok(r.lines.length >= 5);
});

let server, port;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { port = server.address().port; resolve(); }); });
});
after(() => new Promise(resolve => server.close(resolve)));
const admin = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };

test('the assistant routes need a login and reject empty questions', async () => {
  const base = `http://127.0.0.1:${port}`;
  const anon = await fetch(base + '/api/v1/ai/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: 'hi' }) });
  assert.strictEqual(anon.status, 401);
  const empty = await fetch(base + '/api/v1/ai/ask', { method: 'POST', headers: admin, body: JSON.stringify({ question: '   ' }) });
  assert.strictEqual(empty.status, 400);
  const ok = await fetch(base + '/api/v1/ai/ask', { method: 'POST', headers: admin, body: JSON.stringify({ question: 'What is running low?' }) });
  const body = await ok.json();
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(body.provider, 'built-in');
  const draft = await fetch(base + '/api/v1/ai/reorder-draft', { headers: admin });
  assert.strictEqual(draft.status, 200);
  assert.ok(typeof (await draft.json()).text === 'string');
});

test('a purchase order moves draft to sent to received, and can be cancelled before it is received', () => {
  const { canMovePo } = require('../lib/assistant');
  assert.ok(canMovePo('draft', 'sent'));
  assert.ok(canMovePo('draft', 'cancelled'));
  assert.ok(canMovePo('sent', 'received'));
  assert.ok(canMovePo('sent', 'cancelled'));
  assert.ok(!canMovePo('draft', 'received'));
  assert.ok(!canMovePo('received', 'sent'));
  assert.ok(!canMovePo('cancelled', 'sent'));
});

test('purchase orders need a login, and saving with nothing to reorder is refused', async () => {
  const base = `http://127.0.0.1:${port}`;
  assert.strictEqual((await fetch(base + '/api/v1/purchase-orders')).status, 401);
  const none = await fetch(base + '/api/v1/purchase-orders', { method: 'POST', headers: admin, body: '{}' });
  assert.strictEqual(none.status, 400);
  const bad = await fetch(base + '/api/v1/purchase-orders/999/status', { method: 'PUT', headers: admin, body: JSON.stringify({ status: 'sent' }) });
  assert.strictEqual(bad.status, 404);
  const list = await fetch(base + '/api/v1/purchase-orders', { headers: admin });
  assert.strictEqual(list.status, 200);
  assert.ok(Array.isArray(await list.json()));
});

test('the win-back draft counts lapsed customers, never names them, and is not sent', () => {
  const people = [
    { name: 'Ana Smith', lastVisit: ago(5) },
    { name: 'Ben Jones', lastVisit: ago(45) },
    { name: 'Cy Lee', lastVisit: null },
  ];
  const d = campaignDraft({ customers: people, topStrain: 'Gelato', now });
  assert.strictEqual(d.count, 2);
  assert.ok(!d.text.includes('Ben') && !d.text.includes('Cy') && !d.text.includes('Ana'));
  assert.ok(d.text.includes('Draft only. Nothing was sent.'));
  const r = ask({ ...base, customers: people, question: 'Draft a win back email' });
  assert.ok(r.answer.startsWith('2 customer(s)'));
  assert.strictEqual(r.draft, d.text);
  assert.ok(!r.draft.includes('Ben Jones') && !r.draft.includes('Cy Lee'));
});
