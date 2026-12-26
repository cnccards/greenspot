const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { computeReturn, reasonError } = require('../lib/returns');
const { expectedCash } = require('../lib/cash-close');

process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const ID_CARD = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSMITH\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';

// ---------- returns (pure) ----------
const sale = { id: 9, status: 'completed', subtotal: 30, discount: 0, total: 34.5, items: [
  { sku: 'A', strain: 'Gelato', grams: 7, price: 20, discount: 0 },
  { sku: 'B', strain: 'Pine', grams: 3.5, price: 10, discount: 0 }] };

test('a return refunds the share of the sale it covers, tax included', () => {
  const part = computeReturn(sale, [{ line: 0, grams: 3.5 }], []);
  assert.strictEqual(part.refundAmount, 11.5);
  const all = computeReturn(sale, undefined, []);
  assert.strictEqual(all.refundAmount, 34.5, 'a full return refunds the whole sale');
  assert.strictEqual(all.lines.length, 2);
});

test('a line cannot be returned more than was sold, and nothing is returned twice', () => {
  assert.ok(computeReturn(sale, [{ line: 0, grams: 8 }], []).error);
  const earlier = [{ orderId: 9, lines: [{ line: 0, grams: 7 }] }];
  assert.strictEqual(computeReturn(sale, undefined, earlier).lines.length, 1, 'only the line still with the customer');
  assert.ok(computeReturn(sale, undefined, [{ orderId: 9, lines: [{ line: 0, grams: 7 }, { line: 1, grams: 3.5 }] }]).error, 'nothing left');
  assert.ok(computeReturn({ ...sale, status: 'voided' }, undefined, []).error);
  assert.ok(computeReturn(sale, [{ line: 5, grams: 1 }], []).error);
});

test('a refund needs a reason of 5 to 140 characters', () => {
  assert.ok(reasonError('no'));
  assert.strictEqual(reasonError('Customer changed their mind'), null);
});

test('a cash refund comes out of that day\'s drawer', () => {
  const day = '2026-12-23';
  const orders = [{ status: 'completed', storeId: 1, paymentMethod: 'cash', total: 50, createdAt: `${day}T15:00:00Z` }];
  const returns = [{ storeId: 1, refundMethod: 'cash', refundAmount: 11.5, date: day }, { storeId: 1, refundMethod: 'card', refundAmount: 9, date: day }];
  assert.deepStrictEqual(expectedCash(orders, 1, day, returns), { expected: 38.5, salesCount: 1 }, 'card refunds do not touch the drawer');
  assert.strictEqual(expectedCash(orders, 1, day).expected, 50, 'no returns, no change');
});

// ---------- over HTTP ----------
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
const stockOf = async sku => (await call('GET', '/api/v1/inventory?storeId=1')).body.find(i => i.sku === sku).quantity;
// The store's day (Michigan time), the same day the drawer route uses by default.
const drawer = async () => (await call('GET', '/api/v1/cash/close')).body.expected;

test('a sale can be partly returned: refunded, drawer adjusted, stock not put back', async () => {
  const sold = await call('POST', '/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'OG-002', grams: 7 }], paymentMethod: 'cash' });
  assert.strictEqual(sold.status, 200, sold.text);
  const stockAfterSale = await stockOf('OG-002');
  const drawerBefore = await drawer();

  const short = await call('POST', `/api/v1/orders/${sold.body.id}/return`, { reason: 'no', refundMethod: 'cash' });
  assert.strictEqual(short.status, 400);
  const bad = await call('POST', `/api/v1/orders/${sold.body.id}/return`, { reason: 'Did not like the strain', refundMethod: 'cash', items: [{ line: 0, grams: 8 }] });
  assert.strictEqual(bad.status, 409, 'cannot return more than was sold');

  const part = await call('POST', `/api/v1/orders/${sold.body.id}/return`, { reason: 'Did not like the strain', refundMethod: 'cash', items: [{ line: 0, grams: 3.5 }] });
  assert.strictEqual(part.status, 201, part.text);
  assert.strictEqual(part.body.restocked, false);
  const refund = part.body.refundAmount;
  assert.ok(refund > 0 && refund < sold.body.total, 'a part refund, not the whole sale');

  assert.ok(Math.abs((drawerBefore - (await drawer())) - refund) < 0.005, 'the drawer goes down by the cash refund');
  assert.strictEqual(await stockOf('OG-002'), stockAfterSale, 'stock is not put back on the shelf');

  const rest = await call('POST', `/api/v1/orders/${sold.body.id}/return`, { reason: 'Returning the rest of it', refundMethod: 'card' });
  assert.strictEqual(rest.status, 201, rest.text);
  assert.ok(rest.body.note, 'a card refund is refunded on the terminal');
  assert.strictEqual((await call('POST', `/api/v1/orders/${sold.body.id}/return`, { reason: 'One more time please', refundMethod: 'cash' })).status, 409, 'nothing left');

  const list = await call('GET', '/api/v1/returns');
  assert.ok(list.body.some(r => r.id === part.body.id));
});

test('growers see a store\'s product codes only when the store has chosen to share them', async () => {
  const g = await call('POST', '/api/v1/growers', { name: 'Codes Farm' });
  await call('PUT', `/api/v1/growers/${g.body.id}/approve`, {});
  const inv = await call('POST', `/api/v1/growers/${g.body.id}/invite`, {});
  const act = await call('POST', '/api/grower/activate', { email: `codes-${Date.now()}@farm.example`, code: inv.body.code, password: 'codes-pass-123' }, { 'Content-Type': 'application/json' });
  const h = { Authorization: 'Bearer ' + act.body.token, 'Content-Type': 'application/json' };

  assert.strictEqual((await call('GET', '/api/grower/store-products?storeId=1', undefined, { 'Content-Type': 'application/json' })).status, 401);
  assert.strictEqual((await call('GET', '/api/grower/store-products?storeId=1', undefined, h)).status, 403, 'off by default');
  assert.strictEqual((await call('PUT', '/api/v1/stores/1/grower-codes', { shared: 'yes' })).status, 400);
  assert.strictEqual((await call('PUT', '/api/v1/stores/1/grower-codes', { shared: true })).body.shared, true);

  await call('POST', '/api/v1/inventory', { storeId: 1, sku: 'SHARE-1', strain: 'Shared Gelato', quantity: 50, price: 40, labResult: 'Pass', notes: 'internal note' });
  const products = await call('GET', '/api/grower/store-products?storeId=1', undefined, h);
  assert.strictEqual(products.status, 200);
  assert.ok(products.body.length > 0 && products.body.every(p => p.sku && p.strain));
  for (const p of products.body) {
    assert.ok(!('quantity' in p) && !('price' in p) && !('notes' in p) && !('labResult' in p), 'no stock, price or notes');
  }
  const stores = await call('GET', '/api/grower/stores', undefined, h);
  assert.strictEqual(stores.body.find(s => s.id === 1).sharesCodes, true);

  await call('PUT', '/api/v1/stores/1/grower-codes', { shared: false });
  assert.strictEqual((await call('GET', '/api/grower/store-products?storeId=1', undefined, h)).status, 403, 'turning it off hides the codes again');
});

test('a card refund is recorded once, with the terminal approval code, and a cash refund has nothing to record', async () => {
  const sold = await call('POST', '/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'OG-002', grams: 7 }], paymentMethod: 'cash' });
  assert.strictEqual(sold.status, 200, sold.text);
  const cardReturn = await call('POST', `/api/v1/orders/${sold.body.id}/return`, { reason: 'Card refund test return', refundMethod: 'card' });
  assert.strictEqual(cardReturn.status, 201);
  assert.strictEqual(cardReturn.body.cardRefundDone, false);
  assert.strictEqual((await call('PUT', `/api/v1/returns/${cardReturn.body.id}/card-refund`, { approvalCode: 'no' })).status, 400);
  const done = await call('PUT', `/api/v1/returns/${cardReturn.body.id}/card-refund`, { approvalCode: 'rf99ab' });
  assert.strictEqual(done.status, 200);
  assert.strictEqual(done.body.cardRefundDone, true);
  assert.strictEqual(done.body.cardRefundRef, 'RF99AB');
  assert.strictEqual((await call('PUT', `/api/v1/returns/${cardReturn.body.id}/card-refund`, { approvalCode: 'RF99AB' })).status, 409, 'recorded only once');

  const cashSale = await call('POST', '/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'OG-002', grams: 3.5 }], paymentMethod: 'cash' });
  const cashReturn = await call('POST', `/api/v1/orders/${cashSale.body.id}/return`, { reason: 'Cash refund test return', refundMethod: 'cash' });
  assert.strictEqual((await call('PUT', `/api/v1/returns/${cashReturn.body.id}/card-refund`, { approvalCode: 'RF99AB' })).status, 409);
});

test('a return can name the lines that come back, and cannot name a line that is not on the sale', async () => {
  const sold = await call('POST', '/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'OG-002', grams: 3.5 }, { sku: 'OG-002', grams: 3.5 }], paymentMethod: 'cash' });
  assert.strictEqual(sold.status, 200, sold.text);
  assert.strictEqual((await call('POST', `/api/v1/orders/${sold.body.id}/return`, { reason: 'Wrong line test', refundMethod: 'cash', items: [{ line: 7, grams: 3.5 }] })).status, 409);
  const one = await call('POST', `/api/v1/orders/${sold.body.id}/return`, { reason: 'Just the second unit', refundMethod: 'cash', items: [{ line: 1, grams: 3.5 }] });
  assert.strictEqual(one.status, 201, one.text);
  assert.strictEqual(one.body.lines[0].line, 1);
});

test('the leadership figures show returns, and the favicon is answered without a 404', async () => {
  const sold = await call('POST', '/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'OG-002', grams: 3.5 }], paymentMethod: 'cash' });
  assert.strictEqual(sold.status, 200, sold.text);
  const ret = await call('POST', `/api/v1/orders/${sold.body.id}/return`, { reason: 'Leadership figure test', refundMethod: 'cash' });
  assert.strictEqual(ret.status, 201);
  // Wide window so the store's local day and the UTC day both fall inside it.
  const d = Date.now(), day = n => new Date(d + n * 86400000).toISOString().slice(0, 10);
  const rep = await call('GET', `/api/v1/reports/leadership?from=${day(-2)}&to=${day(2)}`);
  assert.strictEqual(rep.status, 200);
  assert.ok(rep.body.kpis.returns >= 1);
  assert.ok(rep.body.kpis.refunds > 0);
  assert.strictEqual(rep.body.kpis.netRevenue, Math.round((rep.body.kpis.revenue - rep.body.kpis.refunds) * 100) / 100);
  const icon = await call('GET', '/favicon.ico');
  assert.strictEqual(icon.status, 204);
});
