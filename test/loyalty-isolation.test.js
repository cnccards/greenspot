// A staff member limited to one store must not see another store's customers or stock through the loyalty routes.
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
const json = async (m, p, b, h = admin) => {
  const r = await fetch(base + p, { method: m, headers: h, body: b === undefined ? undefined : JSON.stringify(b) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

test('loyalty and segment routes show only the signed-in staff member\'s store', async () => {
  // The sample data belongs to the first store. Make a second store with nothing in it, and a cashier who can only see that one.
  const made = await json('POST', '/api/v1/stores', { name: 'Isolated Store' });
  assert.ok(made.status === 200 || made.status === 201, 'store created: ' + made.status);
  const storeId = made.body.id;
  const email = `iso-${Math.random().toString(36).slice(2)}@example.com`;
  const staff = await json('POST', '/api/v1/staff', { name: 'Isolated Cashier', email, password: 'isolated-password-1', role: 'cashier', storeIds: [storeId] });
  assert.ok(staff.status === 200 || staff.status === 201, 'staff created: ' + staff.status);
  const login = await json('POST', '/api/v1/session/login', { email, password: 'isolated-password-1' }, { 'Content-Type': 'application/json' });
  assert.strictEqual(login.status, 200, 'cashier signs in');
  const mine = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };

  // Whatever the admin can see, the cashier must not see the first store's customers.
  const everyone = await json('GET', '/api/segments', undefined, admin);
  assert.ok(everyone.body.length > 0, 'the sample store has customers (so the check means something)');
  const name = everyone.body[0].name;
  // The marketing list needs the customers_edit permission, which a cashier does not have.
  const seg = await json('GET', '/api/segments', undefined, mine);
  assert.strictEqual(seg.status, 403, 'a cashier cannot open the marketing list');

  const loyal = await json('GET', '/api/loyalty/' + encodeURIComponent(name), undefined, mine);
  assert.strictEqual(loyal.status, 200, loyal.body && loyal.body.error);
  assert.deepStrictEqual(loyal.body.past, [], 'the other store\'s purchase history is not matched');
  assert.deepStrictEqual(loyal.body.onSaleNow, [], 'no stock from another store is shown as on sale');
  assert.deepStrictEqual(loyal.body.recommendations, [], 'no stock from another store is recommended');
});

test('the customer list, one customer, and walk-up spots are limited to the staff member\'s store, and walk-up spots need a sign-in', async () => {
  const made = await json('POST', '/api/v1/stores', { name: 'Second Isolated Store' });
  const storeId = made.body.id;
  const email = `iso2-${Math.random().toString(36).slice(2)}@example.com`;
  await json('POST', '/api/v1/staff', { name: 'Second Cashier', email, password: 'isolated-password-2', role: 'cashier', storeIds: [storeId] });
  const login = await json('POST', '/api/v1/session/login', { email, password: 'isolated-password-2' }, { 'Content-Type': 'application/json' });
  const mine = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };

  const everyone = await json('GET', '/api/v1/customers', undefined, admin);
  assert.ok(everyone.body.length > 0, 'the sample store has customers');
  const other = everyone.body[0];

  assert.deepStrictEqual((await json('GET', '/api/v1/customers', undefined, mine)).body, [], 'no customers from the other store in the list');
  assert.strictEqual((await json('GET', '/api/v1/customers/' + other.id, undefined, mine)).status, 404, 'one customer from the other store is not found');
  assert.deepStrictEqual((await json('GET', '/api/v1/customers/duplicates', undefined, mine)).body, [], 'no duplicate check across stores');

  const anon = await fetch(base + '/api/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.strictEqual(anon.status, 401, 'anyone without a staff sign-in cannot issue a walk-up spot');

  const spot = await json('POST', '/api/orders', {}, mine);
  assert.strictEqual(spot.status, 200, JSON.stringify(spot.body));
  const mineOrders = await json('GET', '/api/orders', undefined, mine);
  const issued = mineOrders.body.find(o => o.id === spot.body.orderId);
  assert.ok(issued, 'the walk-up spot is in this store\'s orders');
  assert.strictEqual(issued.storeId, storeId, 'and it belongs to this store');
});
