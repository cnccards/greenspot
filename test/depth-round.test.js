// Depth round: customer payment plans, lots waiting on lab results, and the store's open/closed status.
const crypto = require('crypto');
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { dateKey } = require('../lib/hours');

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
const shopper = async () => {
  const acc = { name: 'Plan Tester', email: `plan-${Math.random().toString(36).slice(2)}@example.com`, phone: '555-0166', password: 'correct horse battery', ageConfirmed: true };
  const reg = await call('POST', '/api/account/register', acc, { 'Content-Type': 'application/json' });
  assert.strictEqual(reg.status, 201, reg.text);
  return { Authorization: 'Bearer ' + reg.body.token, 'Content-Type': 'application/json' };
};

test('a payment plan needs one payment marked as the rest, and fixed payments within the subtotal', async () => {
  await call('PUT', '/api/v1/store', { name: 'Plan Store', state: 'MI' });
  const prov = await call('PUT', '/api/v1/stores/1/payment-provider', { provider: 'terminal' });
  assert.strictEqual(prov.status, 200, prov.text);
  const h = await shopper();
  const plan = (p) => call('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 1 }], storeId: 1, paymentPlan: p }, h);
  const good = await plan([{ method: 'cash', amount: 5 }, { method: 'pin_debit', amount: 'rest' }]);
  assert.strictEqual(good.status, 201, good.text);
  assert.strictEqual(good.body.paymentPlan.length, 2, 'the plan is kept on the order');
  assert.strictEqual((await plan([{ method: 'cash', amount: 5 }, { method: 'pin_debit', amount: 5 }])).status, 400, 'one must be the rest');
  assert.strictEqual((await plan([{ method: 'cash', amount: 'rest' }, { method: 'pin_debit', amount: 'rest' }])).status, 400, 'only one rest');
  assert.strictEqual((await plan([{ method: 'cash', amount: 5 }, { method: 'cash', amount: 'rest' }])).status, 400, 'each method once');
  assert.strictEqual((await plan([{ method: 'cash', amount: 9999 }, { method: 'pin_debit', amount: 'rest' }])).status, 201, 'a fixed amount is checked against the real total at pickup');
  assert.strictEqual((await plan([{ method: 'bitcoin', amount: 5 }, { method: 'pin_debit', amount: 'rest' }])).status, 400, 'only the methods the store takes');
  const none = await call('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 1 }], storeId: 1 }, h);
  assert.strictEqual(none.body.paymentPlan, null, 'no plan is fine');
});

test('a lot waiting on its lab result is listed on the register', async () => {
  const made = await call('POST', '/api/v1/inventory', { storeId: 1, sku: 'LAB-WAIT-1', strain: 'Lab Waiting', quantity: 40, price: 20, labResult: 'Pending' });
  assert.ok(made.status === 200 || made.status === 201, made.text);
  const list = await call('GET', '/api/v1/lots/awaiting-lab');
  assert.strictEqual(list.status, 200);
  const lot = list.body.find(x => x.sku === 'LAB-WAIT-1');
  assert.ok(lot, 'shows up in the waiting list');
  assert.strictEqual((await call('PUT', `/api/v1/inventory/${lot.id}/lab`, { result: 'Pass' })).status, 200);
  assert.ok(!(await call('GET', '/api/v1/lots/awaiting-lab')).body.some(x => x.sku === 'LAB-WAIT-1'), 'gone once it passes');
});

test('the store status says closed today when today is a closure, and open with no hours set', async () => {
  const none = await call('PUT', '/api/v1/stores/1/hours', { text: '' });
  assert.ok(none.status === 200 || none.status === 400, none.text);
  const noHours = await call('GET', '/api/v1/stores/1/status');
  assert.strictEqual(noHours.status, 200);
  assert.strictEqual(noHours.body.open, true);
  assert.strictEqual(noHours.body.reason, 'no_hours');

  const today = dateKey(new Date(), 'America/Detroit');
  const ALL_WEEK = 'Sun 00:00-23:59\nMon 00:00-23:59\nTue 00:00-23:59\nWed 00:00-23:59\nThu 00:00-23:59\nFri 00:00-23:59\nSat 00:00-23:59';
  const set = await call('PUT', '/api/v1/stores/1/hours', { text: `${ALL_WEEK}\n${today} closed` });
  assert.strictEqual(set.status, 200, set.text);
  const closed = await call('GET', '/api/v1/stores/1/status');
  assert.strictEqual(closed.body.open, false);
  assert.strictEqual(closed.body.reason, 'closed_today');
});

const ID_SCAN = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSMITH\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';

test('a planned split is taken at pickup: the fixed part, then the rest after tax', async () => {
  await call('PUT', '/api/v1/stores/1/hours', { text: '' }); // earlier tests set a closure for today
  const h = await shopper();
  const placed = await call('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 1 }], storeId: 1, paymentPlan: [{ method: 'cash', amount: 5 }, { method: 'pin_debit', amount: 'rest' }] }, h);
  assert.strictEqual(placed.status, 201, placed.text);
  const id = placed.body.id;
  const noCode = await call('POST', `/api/v1/orders/${id}/fulfil`, { idScan: ID_SCAN, splits: [{ method: 'cash', amount: 5 }, { method: 'pin_debit', amount: 'rest' }] });
  assert.strictEqual(noCode.status, 400, 'the card part needs its approval code: ' + noCode.text);
  const done = await call('POST', `/api/v1/orders/${id}/fulfil`, { idScan: ID_SCAN, splits: [{ method: 'cash', amount: 5 }, { method: 'pin_debit', amount: 'rest', approvalCode: 'PK1234' }] });
  assert.strictEqual(done.status, 200, done.text);
  assert.strictEqual(done.body.paymentMethod, 'split');
  assert.strictEqual(done.body.payment.splits.length, 2);
  assert.strictEqual(done.body.payment.splits[0].amount, 5, 'cash part is the fixed amount');
  assert.ok(Math.abs(done.body.payment.splits[0].amount + done.body.payment.splits[1].amount - done.body.total) < 0.005, 'the parts add up to the total with tax');
});

test('a planned fixed amount that is more than the total is refused at pickup, and nothing is charged', async () => {
  await call('PUT', '/api/v1/stores/1/hours', { text: '' });
  const h = await shopper();
  const placed = await call('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 1 }], storeId: 1, paymentPlan: [{ method: 'cash', amount: 9999 }, { method: 'pin_debit', amount: 'rest' }] }, h);
  const bad = await call('POST', `/api/v1/orders/${placed.body.id}/fulfil`, { idScan: ID_SCAN, splits: [{ method: 'cash', amount: 9999 }, { method: 'pin_debit', amount: 'rest', approvalCode: 'PK9999' }] });
  assert.strictEqual(bad.status, 400, bad.text);
  const still = await call('GET', '/api/v1/orders');
  assert.strictEqual(still.body.find(o => o.id === placed.body.id).status, 'pending', 'still open for a corrected handover');
});

const shelf = async () => {
  const list = await call('GET', '/api/v1/inventory?storeId=1');
  return list.body.filter(x => x.sku === 'OG-002' && (x.storeId || 1) === 1).reduce((s, x) => s + x.quantity, 0);
};

test('staff can cancel an online pickup with a reason: stock goes back, the customer cannot pick it up, and the cancel is logged', async () => {
  await call('PUT', '/api/v1/stores/1/hours', { text: '' });
  const h = await shopper();
  const before = await shelf();
  const placed = await call('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 1 }], storeId: 1 }, h);
  assert.strictEqual(placed.status, 201, placed.text);
  const held = await shelf();
  assert.ok(held < before, 'the order holds stock');
  const id = placed.body.id;

  assert.strictEqual((await call('POST', `/api/v1/orders/${id}/cancel`, {})).status, 400, 'a reason is required');
  assert.strictEqual((await call('POST', `/api/v1/orders/${id}/cancel`, { reason: 'x' })).status, 400, 'a reason has at least five characters');
  assert.strictEqual((await call('POST', `/api/v1/orders/${id}/cancel`, { reason: 'Out of stock on the shelf' }, h)).status, 401, 'a customer login is not staff');

  const done = await call('POST', `/api/v1/orders/${id}/cancel`, { reason: 'Out of stock on the shelf' });
  assert.strictEqual(done.status, 200, done.text);
  assert.strictEqual(done.body.status, 'cancelled');
  assert.strictEqual(done.body.cancelledBy, 'store', 'the customer sees that the store cancelled, not which staff member');
  assert.strictEqual(await shelf(), before, 'stock is back on the shelf');
  assert.strictEqual((await call('POST', `/api/v1/orders/${id}/cancel`, { reason: 'Out of stock on the shelf' })).status, 409, 'only once');
  assert.strictEqual((await call('POST', `/api/account/orders/${id}/on-the-way`, {}, h)).status, 409, 'the customer is no longer on the way to anything');

  const audit = await call('GET', '/api/v1/compliance/records');
  assert.strictEqual(audit.status, 200, audit.text);
  assert.ok(JSON.stringify(audit.body).includes('order_cancel'), 'the cancel is in the audit log');
});

test('the customer sees the store\'s reason on the order page after a store cancel, and no reason after their own cancel', async () => {
  await call('PUT', '/api/v1/stores/1/hours', { text: '' });
  const h = await shopper();
  const a = await call('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 1 }], storeId: 1 }, h);
  await call('POST', `/api/v1/orders/${a.body.id}/cancel`, { reason: 'Lot pulled after a recall notice' });
  const mine = await call('GET', '/api/account/orders', undefined, h);
  const row = mine.body.find(o => o.id === a.body.id);
  assert.strictEqual(row.cancelledBy, 'store');
  assert.strictEqual(row.cancelReason, 'Lot pulled after a recall notice');

  const b = await call('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 1 }], storeId: 1 }, h);
  await call('POST', `/api/account/orders/${b.body.id}/cancel`, {}, h);
  const again = await call('GET', '/api/account/orders', undefined, h);
  const own = again.body.find(o => o.id === b.body.id);
  assert.strictEqual(own.cancelledBy, 'customer');
  assert.strictEqual(own.cancelReason, null, 'no reason is shown for the customer\'s own cancel');
});
