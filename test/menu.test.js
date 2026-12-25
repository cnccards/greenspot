const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { app } = require('../server');
let server, base;
const admin = { 'X-Admin-Token': 'test-admin-token' };
before(async () => {
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
after(() => new Promise(resolve => server.close(resolve)));
const call = (method, path, body, headers = {}) => fetch(base + path, {
  method, headers: { 'Content-Type': 'application/json', ...headers },
  body: body === undefined ? undefined : JSON.stringify(body),
}).then(async r => ({ status: r.status, body: await r.json().catch(() => null) }));

async function newStore(name) {
  const r = await call('POST', '/api/v1/stores', { name, state: 'MI' }, admin);
  assert.strictEqual(r.status, 201);
  return r.body.id;
}
async function newLot(storeId, fields) {
  const r = await call('POST', '/api/v1/inventory', { storeId, quantity: 50, price: 40, thc: 24, ...fields }, admin);
  assert.ok(r.status < 300, 'lot created');
  return r.body;
}

test('a store menu shows only lab-passed lots with stock, and no internal fields', async () => {
  const sid = await newStore('Menu shop');
  await newLot(sid, { sku: 'M-PASS', strain: 'Menu Gelato', labResult: 'Pass', notes: 'internal note', grower: 'Secret Farm', cost: 12 });
  await newLot(sid, { sku: 'M-PEND', strain: 'Pending Kush', labResult: 'Pending' });
  await newLot(sid, { sku: 'M-FAIL', strain: 'Failed Haze', labResult: 'Fail' });
  await newLot(sid, { sku: 'M-OUT', strain: 'Empty Haze', quantity: 0, labResult: 'Pass' });
  const menu = await call('GET', `/api/v1/public/stores/${sid}/menu`);
  assert.strictEqual(menu.status, 200);
  assert.deepStrictEqual(menu.body.products.map(p => p.name), ['Menu Gelato']);
  assert.deepStrictEqual(Object.keys(menu.body.products[0]).sort(), ['category', 'id', 'mgPerPiece', 'name', 'price', 'thc', 'unit']);
  assert.strictEqual(menu.body.products[0].category, 'Other');
});

test('one store menu never shows another store lots or deals', async () => {
  const a = await newStore('Shop A');
  const b = await newStore('Shop B');
  await newLot(a, { sku: 'A-1', strain: 'Only At A', labResult: 'Pass' });
  const saved = await call('PUT', `/api/v1/stores/${a}/deals`, { deals: [{ title: 'A only deal', detail: 'Shop A' }] }, admin);
  assert.strictEqual(saved.status, 200);
  const menuB = await call('GET', `/api/v1/public/stores/${b}/menu`);
  assert.ok(!menuB.body.products.some(p => p.name === 'Only At A'));
  assert.deepStrictEqual(menuB.body.deals, []);
});

test('staff set a menu category for a lot, and the compliance category does not change', async () => {
  const sid = await newStore('Category shop');
  const lot = await newLot(sid, { sku: 'C-1', strain: 'Cat Lot', labResult: 'Pass' });
  const bad = await call('PUT', `/api/v1/inventory/${lot.id}/menu`, { menuCategory: 'Snacks' }, admin);
  assert.strictEqual(bad.status, 400);
  const good = await call('PUT', `/api/v1/inventory/${lot.id}/menu`, { menuCategory: 'Edibles' }, admin);
  assert.strictEqual(good.status, 200);
  const menu = await call('GET', `/api/v1/public/stores/${sid}/menu`);
  assert.strictEqual(menu.body.products[0].category, 'Edibles');
  const after = await call('GET', `/api/v1/inventory/${lot.id}`, undefined, admin);
  assert.strictEqual(after.body.category, undefined);
  assert.strictEqual(after.body.menuCategory, 'Edibles');
});

test('menu category needs stock permission, so the public cannot change it', async () => {
  const sid = await newStore('Guard shop');
  const lot = await newLot(sid, { sku: 'G-1', strain: 'Guard Lot', labResult: 'Pass' });
  const r = await call('PUT', `/api/v1/inventory/${lot.id}/menu`, { menuCategory: 'Flower' });
  assert.strictEqual(r.status, 401);
});

test('deals are capped, validated, and need a store login', async () => {
  const sid = await newStore('Deal shop');
  const none = await call('PUT', `/api/v1/stores/${sid}/deals`, { deals: [] });
  assert.strictEqual(none.status, 401);
  const nine = Array.from({ length: 9 }, (_, i) => ({ title: 'Deal ' + i, detail: '' }));
  assert.strictEqual((await call('PUT', `/api/v1/stores/${sid}/deals`, { deals: nine }, admin)).status, 400);
  assert.strictEqual((await call('PUT', `/api/v1/stores/${sid}/deals`, { deals: [{ title: '', detail: 'x' }] }, admin)).status, 400);
  const ok = await call('PUT', `/api/v1/stores/${sid}/deals`, { deals: [{ title: '2 for $60', detail: 'Any 3.5 g flower' }] }, admin);
  assert.strictEqual(ok.status, 200);
  const menu = await call('GET', `/api/v1/public/stores/${sid}/menu`);
  assert.deepStrictEqual(menu.body.deals, [{ title: '2 for $60', detail: 'Any 3.5 g flower' }]);
});

test('store finder lists open stores with name, state and address only', async () => {
  const sid = await newStore('Finder shop');
  const addr = await call('PUT', `/api/v1/stores/${sid}`, { address: '12 Main St, Ann Arbor, MI' }, admin);
  assert.strictEqual(addr.status, 200);
  assert.strictEqual((await call('PUT', `/api/v1/stores/${sid}`, { address: 'x'.repeat(121) }, admin)).status, 400);
  const list = await call('GET', '/api/v1/public/stores');
  const row = list.body.find(s => s.id === sid);
  assert.ok(row, 'open store is listed');
  assert.strictEqual(row.address, '12 Main St, Ann Arbor, MI');
  assert.deepStrictEqual(Object.keys(row).sort(), ['address', 'id', 'name', 'state']);
});

test('the menu and finder pages are served', async () => {
  const menu = await fetch(base + '/menu.html');
  assert.strictEqual(menu.status, 200);
  assert.ok((await menu.text()).includes('/api/v1/public/stores/'));
  const finder = await fetch(base + '/stores.html');
  assert.strictEqual(finder.status, 200);
});

test('the public lot list needs a store, hides notes, and never shows another store', async () => {
  const a = await newStore('Lot shop A');
  const b = await newStore('Lot shop B');
  await newLot(a, { sku: 'L-A', strain: 'Lot A Only', labResult: 'Pass', notes: 'internal special note' });
  await newLot(b, { sku: 'L-B', strain: 'Lot B Only', labResult: 'Pass' });
  const none = await call('GET', '/api/grower/lots');
  assert.deepStrictEqual(none.body, []);
  const lotsA = await call('GET', `/api/grower/lots?storeId=${a}`);
  assert.deepStrictEqual(lotsA.body.map(l => l.strain), ['Lot A Only']);
  assert.ok(!('notes' in lotsA.body[0]));
  const lotsB = await call('GET', `/api/grower/lots?storeId=${b}`);
  assert.ok(!lotsB.body.some(l => l.strain === 'Lot A Only'));
});
