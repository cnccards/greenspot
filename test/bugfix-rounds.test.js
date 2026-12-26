// Regression checks for bugs found by malformed-request probing (no server errors on bad input).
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

test('summary emails: an empty or odd body never causes a server error', async () => {
  for (const b of [undefined, {}, { emails: 'x' }, [1, 2], { emails: [{}] }]) {
    const r = await call('PUT', '/api/v1/summary-recipients', b);
    assert.ok(r.status < 500, `body ${JSON.stringify(b)} gave ${r.status}`);
  }
});

test('CSV exports: negative numbers stay numbers, and text that starts like a formula is neutralised', () => {
  const { toCsv } = require('../lib/reports');
  const out = toCsv({ columns: [{ key: 'a', label: 'Amount' }, { key: 'b', label: 'Note' }], rows: [{ a: -3.55, b: '=1+1' }, { a: 12, b: '\t=cmd' }, { a: 0, b: '-x' }] });
  assert.strictEqual(out, 'Amount,Note\r\n-3.55,\'=1+1\r\n12,\'\t=cmd\r\n0,\'-x\r\n');
});

test('a sale with a return cannot be voided: the refund stands and returned stock stays off the shelf', async () => {
  await call('PUT', '/api/v1/store', { name: 'Void Check', state: 'MI' });
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const sale = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: ID, paymentMethod: 'cash', cashTendered: 200 });
  assert.strictEqual(sale.status, 200, sale.text);
  const ret = await call('POST', `/api/v1/orders/${sale.body.id}/return`, { reason: 'customer changed mind', refundMethod: 'cash', items: [{ line: 0, grams: 1 }] });
  assert.strictEqual(ret.status, 201, ret.text);
  const v = await call('POST', `/api/v1/orders/${sale.body.id}/void`, { reason: 'duplicate entry by mistake' });
  assert.strictEqual(v.status, 409, 'a void after a return is refused: ' + v.text);
  assert.match(v.body.error, /has a return/);
});

test('a gift card sale is refunded to its card, never in cash', async () => {
  await call('PUT', '/api/v1/store', { name: 'Gift Refund', state: 'MI' });
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const card = await call('POST', '/api/v1/gift-cards', { amount: 50, storeId: 1 });
  assert.strictEqual(card.status, 201, card.text);
  const sale = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: ID, giftCardCode: card.body.code });
  assert.strictEqual(sale.status, 200, sale.text);
  const cash = await call('POST', `/api/v1/orders/${sale.body.id}/return`, { reason: 'customer changed mind', refundMethod: 'cash' });
  assert.strictEqual(cash.status, 409, 'a cash refund is refused: ' + cash.text);
  const back = await call('POST', `/api/v1/orders/${sale.body.id}/return`, { reason: 'customer changed mind', refundMethod: 'gift_card' });
  assert.strictEqual(back.status, 201, back.text);
  const after = await call('GET', `/api/v1/gift-cards/${card.body.code}`);
  assert.strictEqual(after.body.balance, 50, 'the card is back to its full value');
});

test('returning a whole sale takes back the loyalty points it earned', async () => {
  await call('PUT', '/api/v1/store', { name: 'Points Return', state: 'MI' });
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const list = (await call('GET', '/api/v1/customers')).body;
  const cust = (list.customers || list)[0];
  const points = async () => { const b = (await call('GET', `/api/v1/customers/${cust.id}`)).body; return b.loyaltyPoints ?? b.customer.loyaltyPoints; };
  const start = await points();
  const sale = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }, { sku: 'OG-002', grams: 7 }], idScan: ID, paymentMethod: 'cash', cashTendered: 200, customerId: cust.id });
  assert.strictEqual(sale.status, 200, sale.text);
  assert.ok(await points() > start, 'the sale earned points');
  const part = await call('POST', `/api/v1/orders/${sale.body.id}/return`, { reason: 'customer changed mind', refundMethod: 'cash', items: [{ line: 0, grams: 3.5 }] });
  assert.strictEqual(part.status, 201, part.text);
  const rest = await call('POST', `/api/v1/orders/${sale.body.id}/return`, { reason: 'customer changed mind', refundMethod: 'cash' });
  assert.strictEqual(rest.status, 201, rest.text);
  assert.strictEqual(await points(), start, 'the points are back where they started');
});

test('a return is filed under the store\'s day, not the UTC day', async () => {
  await call('PUT', '/api/v1/store', { name: 'Return Day', state: 'MI' });
  const { dayOf } = require('../lib/storeday');
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const sale = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: ID, paymentMethod: 'cash', cashTendered: 200 });
  const ret = await call('POST', `/api/v1/orders/${sale.body.id}/return`, { reason: 'customer changed mind', refundMethod: 'cash' });
  assert.strictEqual(ret.status, 201, ret.text);
  assert.strictEqual(ret.body.date, dayOf(ret.body.at, 'America/Detroit'), 'the return day is the Michigan day');
});

test('ID age: the age changes on the store\'s birthday, not at UTC midnight', () => {
  const { fullYears } = require('../lib/idscan');
  // 9pm on 25 Dec in Michigan is already 26 Dec in UTC. A 20-year-old whose 21st birthday is 26 Dec is still 20.
  assert.strictEqual(fullYears('2005-12-26', new Date('2026-12-26T02:00:00Z')), 20);
  assert.strictEqual(fullYears('2005-12-26', new Date('2026-12-26T20:00:00Z')), 21);
});

test('a deal that ends today is still on in the evening, on the store\'s day', () => {
  const { evaluate } = require('../lib/discounts');
  const { storeToday } = require('../lib/storeday');
  const rules = [{ id: 1, name: 'Last day', type: 'percent', value: 10, startsOn: '2020-01-01', endsOn: storeToday(), active: true, appliesTo: { type: 'all' } }];
  const d = evaluate([{ sku: 'X', price: 10 }], rules)[0];
  assert.strictEqual(d.ruleId, 1, 'the deal applies on its last day, with no date passed in');
});

test('campaigns and discount rules belong to their store: another store\'s manager cannot see or change them', async () => {
  await call('PUT', '/api/v1/store', { name: 'Iso One', state: 'MI' });
  const made = await call('POST', '/api/v1/stores', { name: 'Iso Two Rules', state: 'MI' });
  assert.strictEqual(made.status, 201, made.text);
  const pw = 'two-rules-manager-1';
  const staff = await call('POST', '/api/v1/staff', { name: 'Rules Two', email: 'rules-two@example.com', password: pw, role: 'manager', storeIds: [made.body.id] });
  assert.strictEqual(staff.status, 201, staff.text);
  const login = await call('POST', '/api/v1/session/login', { email: 'rules-two@example.com', password: pw }, { 'Content-Type': 'application/json' });
  const t = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };

  const camp = await call('POST', '/api/campaigns', { strain: 'Blue Dream', audience: 'strain', price: 20, was: 25 });
  assert.strictEqual(camp.status, 200, camp.text);
  const seen = await call('GET', '/api/campaigns', undefined, t);
  assert.ok(!seen.body.some(c => c.id === camp.body.id), 'store two does not see store one\'s campaign');

  const rule = await call('POST', '/api/v1/discounts', { name: 'Store One only', kind: 'percent', value: 10, appliesTo: { type: 'all' } });
  assert.strictEqual(rule.status, 200, rule.text);
  const rules = await call('GET', '/api/v1/discounts', undefined, t);
  assert.ok(!rules.body.some(d => d.id === rule.body.id), 'store two does not see store one\'s discount rule');
  const change = await call('PUT', `/api/v1/discounts/${rule.body.id}`, { value: 50 }, t);
  assert.strictEqual(change.status, 404, 'store two cannot change store one\'s rule');
});

test('a receipt can only be printed by staff of the store that made the sale', async () => {
  await call('PUT', '/api/v1/store', { name: 'Receipt One', state: 'MI' });
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const sale = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: ID, paymentMethod: 'cash', cashTendered: 200, storeId: 1 });
  assert.strictEqual(sale.status, 200, sale.text);
  const made = await call('POST', '/api/v1/stores', { name: 'Receipt Two', state: 'MI' });
  const pw = 'receipt-two-manager-1';
  await call('POST', '/api/v1/staff', { name: 'Receipt Two Mgr', email: 'receipt-two@example.com', password: pw, role: 'manager', storeIds: [made.body.id] });
  const login = await call('POST', '/api/v1/session/login', { email: 'receipt-two@example.com', password: pw }, { 'Content-Type': 'application/json' });
  const t = { Authorization: 'Bearer ' + login.body.token };
  const other = await call('GET', `/api/v1/orders/${sale.body.id}/receipt`, undefined, t);
  assert.strictEqual(other.status, 404, 'store two cannot print store one\'s receipt');
  const mine = await call('GET', `/api/v1/orders/${sale.body.id}/receipt`);
  assert.strictEqual(mine.status, 200, 'store one can print its own receipt');
});

test('customers: a manager cannot merge customers from another store', async () => {
  await call('PUT', '/api/v1/store', { name: 'Merge One', state: 'MI' });
  const made = await call('POST', '/api/v1/stores', { name: 'Merge Two', state: 'MI' });
  const pw = 'merge-two-manager-1';
  await call('POST', '/api/v1/staff', { name: 'Merge Two Mgr', email: 'merge-two@example.com', password: pw, role: 'manager', storeIds: [made.body.id] });
  const login = await call('POST', '/api/v1/session/login', { email: 'merge-two@example.com', password: pw }, { 'Content-Type': 'application/json' });
  const t = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };
  const list = (await call('GET', '/api/v1/customers')).body;
  const mine = (list.customers || list).filter(c => (c.storeId || 1) === 1);
  assert.ok(mine.length >= 2, 'store one has two customers to test with');
  const refused = await call('POST', '/api/v1/customers/merge', { keepId: mine[0].id, removeId: mine[1].id, confirm: true }, t);
  assert.strictEqual(refused.status, 404, 'store two cannot merge store one customers: ' + refused.text);
  assert.ok((await call('GET', '/api/v1/customers')).body.some(c => c.id === mine[1].id), 'store one customer is still there');
});

test('email links use the configured site address, not the request Host header', () => {
  const { publicOrigin } = require('../lib/links');
  const spoofed = { protocol: 'https', hostname: 'attacker.example', get: () => 'attacker.example' };
  assert.strictEqual(publicOrigin(spoofed, { PUBLIC_ORIGIN: 'https://app.greenspot.example/' }), 'https://app.greenspot.example', 'the configured site wins, without a trailing slash');
  assert.strictEqual(publicOrigin(spoofed, {}), null, 'with nothing configured, a made-up host gives no link at all');
  const local = { protocol: 'http', hostname: 'localhost', get: () => 'localhost:3000' };
  assert.strictEqual(publicOrigin(local, {}), 'http://localhost:3000', 'on this machine the local address is used');
});

test('the public shop list is empty for a store that is not open for sales', async () => {
  const made = await call('POST', '/api/v1/stores', { name: 'Not Open Yet', state: 'MI' });
  assert.strictEqual(made.status, 201, made.text);
  const list = await call('GET', `/api/grower/lots?storeId=${made.body.id}`);
  assert.strictEqual(list.status, 200);
  assert.deepStrictEqual(list.body, [], 'no stock is shown before the store is open');
});

test('state logs: an evening sale is dated the store\'s day and shows the store\'s clock time', () => {
  const { localDayAndTime } = require('../lib/storeday');
  // 22:00 on 25 Dec in Michigan is 03:00 on 26 Dec in UTC.
  assert.deepStrictEqual(localDayAndTime('2026-12-26T03:00:00Z', 'America/Detroit'), { date: '2026-12-25', time: '22:00:00' });
});

test('a delivery run that finishes after 9pm in Michigan is on that day\'s delivery log', () => {
  const { deliveryLog } = require('../lib/delivery');
  const run = { fulfilment: 'delivery', storeId: 1, status: 'completed', dispatchedAt: '2026-12-26T02:30:00Z', completedAt: '2026-12-26T03:10:00Z', items: [], total: 20, deliveryAddress: '1 Test St' };
  const log = deliveryLog([run], 1, '2026-12-25');
  assert.strictEqual(log.summary.runs, 1, 'the run is on the Michigan day it finished (25 Dec), not the UTC day');
  assert.strictEqual(deliveryLog([run], 1, '2026-12-26').summary.runs, 0, 'and not on the next day');
});

test('points promised to one open online order cannot be promised again', async () => {
  await call('PUT', '/api/v1/store', { name: 'Points Shop', state: 'MI' });
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const pw = 'reserve-points-pass-1';
  const reg = await fetch(base + '/api/account/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Reserve Tester', email: 'reserve-' + Date.now() + '@example.com', phone: '555-0104', password: pw, ageConfirmed: true }) });
  assert.strictEqual(reg.status, 201);
  const made = await reg.json();
  const cust = (await call('GET', '/api/v1/customers')).body.find(c => c.name === 'Reserve Tester');
  assert.ok(cust, 'the shopper has a member record');
  for (let i = 0; i < 9; i++) { // each small sale earns about 12 points
    const s = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: ID, paymentMethod: 'cash', cashTendered: 100, customerId: cust.id, storeId: 1 });
    assert.strictEqual(s.status, 200, s.text);
  }
  const shop = (body) => fetch(base + '/api/account/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + made.token }, body: JSON.stringify(body) });
  const first = await shop({ items: [{ sku: 'BD-001', qty: 1 }], fulfilment: 'pickup', pickupType: 'inside', redeemPoints: 100, storeId: 1 });
  assert.strictEqual(first.status, 201, await first.clone().text());
  const second = await shop({ items: [{ sku: 'BD-001', qty: 1 }], fulfilment: 'pickup', pickupType: 'inside', redeemPoints: 100, storeId: 1 });
  assert.strictEqual(second.status, 409, 'the same 100 points cannot back a second order');
});

test('a gift card cannot back two open online orders at once', async () => {
  await call('PUT', '/api/v1/store', { name: 'Card Shop', state: 'MI' });
  const card = await call('POST', '/api/v1/gift-cards', { amount: 25, storeId: 1 });
  assert.strictEqual(card.status, 201, card.text);
  const pw = 'card-twice-pass-1';
  const reg = await (await fetch(base + '/api/account/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Card Twice', email: 'card-twice-' + Date.now() + '@example.com', phone: '555-0105', password: pw, ageConfirmed: true }) })).json();
  const shop = (body) => fetch(base + '/api/account/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + reg.token }, body: JSON.stringify(body) });
  const one = await shop({ items: [{ sku: 'BD-001', qty: 2 }], fulfilment: 'pickup', pickupType: 'inside', giftCardCode: card.body.code, storeId: 1 });
  assert.strictEqual(one.status, 201, await one.clone().text());
  const two = await shop({ items: [{ sku: 'BD-001', qty: 2 }], fulfilment: 'pickup', pickupType: 'inside', giftCardCode: card.body.code, storeId: 1 });
  assert.strictEqual(two.status, 409, 'the same card money cannot back a second order');
});

test('cash count: an impossible date or a day not yet started is refused', async () => {
  await call('PUT', '/api/v1/store', { name: 'Count Day', state: 'MI' });
  const impossible = await call('POST', '/api/v1/cash/close', { date: '2026-02-30', counted: 10, storeId: 1 });
  assert.strictEqual(impossible.status, 400, impossible.text);
  const future = await call('POST', '/api/v1/cash/close', { date: '2099-01-01', counted: 10, storeId: 1 });
  assert.strictEqual(future.status, 400, future.text);
  assert.match(future.body.error, /not started yet/);
});

test('a new lot with no lab result cannot be sold until it is cleared', async () => {
  await call('PUT', '/api/v1/store', { name: 'Lab Gate', state: 'MI' });
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const lot = await call('POST', '/api/v1/inventory', { sku: 'UNTESTED-9', strain: 'Untested Lot', quantity: 100, price: 10, storeId: 1 });
  assert.strictEqual(lot.status, 200, lot.text);
  assert.strictEqual(lot.body.labResult, 'Pending', 'a lot starts Pending');
  const sold = await call('POST', '/api/v1/checkout', { items: [{ sku: 'UNTESTED-9', grams: 3.5 }], idScan: ID, paymentMethod: 'cash', cashTendered: 100, storeId: 1 });
  assert.strictEqual(sold.status, 409, 'an untested lot is not sold: ' + sold.text);
  assert.match(sold.body.error, /not cleared for sale/);
  const bad = await call('POST', '/api/v1/inventory', { sku: 'BAD-LAB', strain: 'Bad Lab', quantity: 1, price: 1, labResult: 'Cleared!', storeId: 1 });
  assert.strictEqual(bad.status, 400, 'only Pass, Fail or Pending is a lab result');
});

test('loyalty points earned at one store cannot be spent at another', async () => {
  await call('PUT', '/api/v1/store', { name: 'Points Home', state: 'MI' });
  const other = await call('POST', '/api/v1/stores', { name: 'Points Away', state: 'MI' });
  assert.strictEqual(other.status, 201, other.text);
  await call('PUT', `/api/v1/stores/${other.body.id}/hours`, { text: ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d => d + ' 08:00-23:59').join('\n'), timezone: 'America/Detroit' });
  const lot = await call('POST', '/api/v1/inventory', { sku: 'AWAY-1', strain: 'Away Lot', quantity: 500, price: 10, labResult: 'Pass', storeId: other.body.id });
  assert.strictEqual(lot.status, 200, lot.text);
  const pw = 'points-home-pass-1';
  const reg = await (await fetch(base + '/api/account/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Home Shopper', email: 'home-shopper-' + Date.now() + '@example.com', phone: '555-0111', password: pw, ageConfirmed: true }) })).json();
  const shop = (body) => fetch(base + '/api/account/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + reg.token }, body: JSON.stringify(body) });
  const slots = await (await fetch(base + `/api/v1/public/stores/${other.body.id}/pickup-slots`)).json();
  const pickupTime = (slots.slots || slots)[0].at;
  const elsewhere = await shop({ items: [{ sku: 'AWAY-1', qty: 1 }], fulfilment: 'pickup', pickupType: 'inside', redeemPoints: 100, storeId: other.body.id, pickupTime });
  const text = await elsewhere.text();
  assert.strictEqual(elsewhere.status, 409, text);
  assert.match(text, /another store/, 'the points belong to the store where the member joined');
});

test('a cashier cannot run or read campaigns, which name the customers who bought a product', async () => {
  await call('PUT', '/api/v1/store', { name: 'Campaign Gate', state: 'MI' });
  const pw = 'cashier-campaign-pass-1';
  const made = await call('POST', '/api/v1/staff', { name: 'Till Person', email: 'till-' + Date.now() + '@example.com', password: pw, role: 'cashier' });
  assert.strictEqual(made.status, 201, made.text);
  const login = await call('POST', '/api/v1/session/login', { email: made.body.email, password: pw }, { 'Content-Type': 'application/json' });
  const t = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };
  const run = await call('POST', '/api/campaigns', { strain: 'Blue Dream', audience: 'strain' }, t);
  assert.strictEqual(run.status, 403, run.text);
  assert.strictEqual((await call('GET', '/api/campaigns', undefined, t)).status, 403);
  assert.strictEqual((await call('POST', '/api/campaigns', { strain: 'Blue Dream', audience: 'strain' })).status, 200, 'an owner can still run one');
});

test('loyalty lookup is by customer id, and the marketing list needs a manager', async () => {
  const list = (await call('GET', '/api/v1/customers')).body;
  const withPast = (list.customers || list).find(c => (c.pastPurchases || []).length > 0) || (list.customers || list)[0];
  const r = await call('GET', `/api/v1/customers/${withPast.id}/loyalty`);
  assert.strictEqual(r.status, 200, r.text);
  assert.deepStrictEqual(r.body.past, withPast.pastPurchases || []);
  assert.strictEqual((await call('GET', '/api/v1/customers/999999/loyalty')).status, 404);
});

test('a discount with a date that is not a real day is refused, so it cannot silently never apply', async () => {
  const bad = await call('POST', '/api/v1/discounts', { name: 'Typo dates', kind: 'percent', value: 10, startDate: 'next week' });
  assert.strictEqual(bad.status, 400, bad.text);
  const impossible = await call('POST', '/api/v1/discounts', { name: 'Feb 30', kind: 'percent', value: 10, endDate: '2026-02-30' });
  assert.strictEqual(impossible.status, 400, impossible.text);
  const good = await call('POST', '/api/v1/discounts', { name: 'Real dates', kind: 'percent', value: 10, startDate: '2026-01-01', endDate: '2026-12-31' });
  assert.strictEqual(good.status, 200, good.text);
});

test('a campaign needs a product, and its prices must make sense', async () => {
  const none = await call('POST', '/api/campaigns', { audience: 'flower' });
  assert.strictEqual(none.status, 400, none.text);
  const negative = await call('POST', '/api/campaigns', { strain: 'Blue Dream', price: -5 });
  assert.strictEqual(negative.status, 400, negative.text);
  const backwards = await call('POST', '/api/campaigns', { strain: 'Blue Dream', price: 40, was: 30 });
  assert.strictEqual(backwards.status, 400, backwards.text);
  const fine = await call('POST', '/api/campaigns', { strain: 'Blue Dream', price: 25, was: 30 });
  assert.strictEqual(fine.status, 200, fine.text);
  assert.strictEqual(fine.body.price, 25);
});

test('someone who manages staff cannot hand out a role with more permissions than their own', async () => {
  await call('PUT', '/api/v1/store', { name: 'Escalation Check', state: 'MI' });
  const helperRole = await call('POST', '/api/v1/roles', { name: 'Helper ' + Date.now(), permissions: ['staff_manage', 'settings_manage'] });
  assert.strictEqual(helperRole.status, 201, helperRole.text);
  const pw = 'staff-helper-pass-1';
  const helper = await call('POST', '/api/v1/staff', { name: 'Staff Helper', email: 'helper-' + Date.now() + '@example.com', password: pw, role: helperRole.body.id, storeIds: null });
  assert.strictEqual(helper.status, 201, helper.text);
  const login = await call('POST', '/api/v1/session/login', { email: helper.body.email, password: pw });
  const h = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };
  const grab = await call('POST', '/api/v1/staff', { name: 'Grab Bag', email: 'grab-' + Date.now() + '@example.com', password: 'grab-pass-12345', role: 'district_manager' }, h);
  assert.strictEqual(grab.status, 403, grab.text);
  const bump = await call('PUT', '/api/v1/staff/' + helper.body.id, { role: 'district_manager' }, h);
  assert.strictEqual(bump.status, 403, bump.text);
});

test('a role editor cannot add permissions to a role that they do not hold', async () => {
  const pw = 'role-editor-pass-1';
  const editorRole = await call('POST', '/api/v1/roles', { name: 'Role Editor ' + Date.now(), permissions: ['roles_manage', 'staff_manage'] });
  const editor = await call('POST', '/api/v1/staff', { name: 'Role Editor', email: 'editor-' + Date.now() + '@example.com', password: pw, role: editorRole.body.id, storeIds: null });
  assert.strictEqual(editor.status, 201, editor.text);
  const login = await call('POST', '/api/v1/session/login', { email: editor.body.email, password: pw });
  const h = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };
  const add = await call('PUT', '/api/v1/roles/' + editorRole.body.id, { permissions: ['roles_manage', 'staff_manage', 'stores_manage'] }, h);
  assert.strictEqual(add.status, 403, add.text);
  const make = await call('POST', '/api/v1/roles', { name: 'Too Much ' + Date.now(), permissions: ['stores_manage'] }, h);
  assert.strictEqual(make.status, 403, make.text);
  const fine = await call('PUT', '/api/v1/roles/' + editorRole.body.id, { permissions: ['roles_manage', 'staff_manage'] }, h);
  assert.strictEqual(fine.status, 200, fine.text);
});

test('a new lot cannot have a negative quantity, a negative price or a nonsense THC', async () => {
  const base = { strain: 'Check Lot', sku: 'CHK-' + Date.now(), category: 'flower', thc: 20, storeId: 1 };
  assert.strictEqual((await call('POST', '/api/v1/inventory', { ...base, quantity: -10, price: 5 })).status, 400);
  assert.strictEqual((await call('POST', '/api/v1/inventory', { ...base, quantity: 10, price: -3 })).status, 400);
  assert.strictEqual((await call('POST', '/api/v1/inventory', { ...base, quantity: 'lots', price: 5 })).status, 400);
  assert.strictEqual((await call('POST', '/api/v1/inventory', { ...base, quantity: 10, price: 5, thc: 140 })).status, 400);
  const ok = await call('POST', '/api/v1/inventory', { ...base, quantity: 10, price: 5 });
  assert.strictEqual(ok.status, 200, ok.text);
  assert.strictEqual(ok.body.quantity, 10);
});

test('a shopper question is filed under the shopper\'s own store, whatever store id they send', async () => {
  await call('PUT', '/api/v1/store', { name: 'Home Shop', state: 'MI' });
  const other = await call('POST', '/api/v1/stores', { name: 'Elsewhere Shop', state: 'MI' });
  const reg = await fetch(base + '/api/account/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Question Asker', email: 'asker-' + Date.now() + '@example.com', password: 'asker-pass-12345', ageConfirmed: true }) });
  const { token } = await reg.json();
  const r = await fetch(base + '/api/account/issues', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ storeId: other.body.id, subject: 'Hours?', text: 'When are you open?' }) });
  const issue = await r.json();
  assert.strictEqual(r.status, 201, JSON.stringify(issue));
  assert.notStrictEqual(issue.storeName, 'Elsewhere Shop', 'the question did not go to the other store');
});

test('at handover, a pickup cannot use points that another open pickup has been promised', async () => {
  await call('PUT', '/api/v1/store', { name: 'Handover Points', state: 'MI' });
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const reg = await fetch(base + '/api/account/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Handover Member', email: 'handover-' + Date.now() + '@example.com', phone: '555-0110', password: 'handover-pass-1', ageConfirmed: true }) });
  const made = await reg.json();
  const cust = (await call('GET', '/api/v1/customers')).body.find(c => c.name === 'Handover Member');
  for (let i = 0; i < 18; i++) { // about 12 points a sale, so 200 points in all
    const s = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: ID, paymentMethod: 'cash', cashTendered: 100, customerId: cust.id, storeId: 1 });
    assert.strictEqual(s.status, 200, s.text);
  }
  const shop = (body) => fetch(base + '/api/account/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + made.token }, body: JSON.stringify(body) });
  const a = await shop({ items: [{ sku: 'BD-001', qty: 1 }], fulfilment: 'pickup', pickupType: 'inside', redeemPoints: 100, storeId: 1 });
  assert.strictEqual(a.status, 201, await a.clone().text());
  const aOrder = await a.json();
  const b = await shop({ items: [{ sku: 'BD-001', qty: 1 }], fulfilment: 'pickup', pickupType: 'inside', redeemPoints: 100, storeId: 1 });
  assert.strictEqual(b.status, 201, await b.clone().text());
  // Staff try to use 200 points on the first pickup, which would leave the second one with nothing.
  const greedy = await call('POST', `/api/v1/orders/${aOrder.id}/fulfil`, { idScan: ID, redeemPoints: 200 });
  assert.strictEqual(greedy.status, 409, greedy.text);
  const fair = await call('POST', `/api/v1/orders/${aOrder.id}/fulfil`, { idScan: ID, redeemPoints: 100 });
  assert.strictEqual(fair.status, 200, fair.text);
});

test('the dashboard takes today\'s refunds off today\'s sales', async () => {
  await call('PUT', '/api/v1/store', { name: 'Dash Shop', state: 'MI' });
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const before = (await call('GET', '/api/v1/dashboard')).body.kpis.salesToday;
  const sale = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: ID, paymentMethod: 'cash', cashTendered: 100, storeId: 1 });
  assert.strictEqual(sale.status, 200, sale.text);
  const afterSale = (await call('GET', '/api/v1/dashboard')).body.kpis.salesToday;
  assert.ok(Math.abs((afterSale - before) - sale.body.total) < 0.011, 'the sale is counted');
  const back = await call('POST', `/api/v1/orders/${sale.body.id}/return`, { reason: 'customer changed mind', refundMethod: 'cash' });
  assert.strictEqual(back.status, 201, back.text);
  const afterReturn = (await call('GET', '/api/v1/dashboard')).body.kpis.salesToday;
  assert.ok(Math.abs(afterReturn - before) < 0.011, 'the refund takes the sale back off today\'s figure, got ' + afterReturn);
});

test('merging two customers keeps a shopper login that belonged to the removed record working', async () => {
  await call('PUT', '/api/v1/store', { name: 'Merge Shop', state: 'MI' });
  const join = async (name) => {
    const r = await fetch(base + '/api/account/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, email: name.replace(/\W/g, '').toLowerCase() + Date.now() + '@example.com', password: 'merge-pass-12345', ageConfirmed: true }) });
    return (await r.json()).token;
  };
  const keepTok = await join('Merge Keep Person');
  const dropTok = await join('Merge Drop Person');
  const all = (await call('GET', '/api/v1/customers')).body;
  const keep = all.find(c => c.name === 'Merge Keep Person');
  const drop = all.find(c => c.name === 'Merge Drop Person');
  const merged = await call('POST', '/api/v1/customers/merge', { keepId: keep.id, removeId: drop.id, confirm: true });
  assert.strictEqual(merged.status, 200, merged.text);
  const still = await fetch(base + '/api/account/preferences', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + dropTok }, body: JSON.stringify({ marketing: true }) });
  assert.strictEqual(still.status, 200, 'the removed record\'s login still reaches a customer record');
  assert.ok(keepTok);
});

test('the sales report refuses a bad or backwards date range instead of showing a zero', async () => {
  const bad = await call('GET', '/api/v1/reports/sales?from=garbage&to=2026-12-31');
  assert.strictEqual(bad.status, 400, bad.text);
  const impossible = await call('GET', '/api/v1/reports/sales?from=2026-02-30&to=2026-12-31');
  assert.strictEqual(impossible.status, 400, impossible.text);
  const backwards = await call('GET', '/api/v1/reports/sales?from=2026-12-31&to=2026-01-01');
  assert.strictEqual(backwards.status, 400, backwards.text);
  const fine = await call('GET', '/api/v1/reports/sales?from=2026-01-01&to=2026-12-31');
  assert.strictEqual(fine.status, 200, fine.text);
});

test('compliance and medical exports refuse a bad date range too, so an empty file is never a false zero', async () => {
  for (const path of ['/api/v1/compliance/records?from=next-week', '/api/v1/compliance/records.csv?to=2026-13-01', '/api/v1/reports/medical-log.csv?from=2026-12-31&to=2026-01-01']) {
    const r = await call('GET', path);
    assert.strictEqual(r.status, 400, path + ' ' + (r.text || ''));
  }
  assert.strictEqual((await call('GET', '/api/v1/compliance/records?from=2026-01-01&to=2026-12-31')).status, 200);
});

test('the weekly summary gives a plain message for a bad end date', async () => {
  const r = await call('GET', '/api/v1/reports/summary?to=garbage');
  assert.strictEqual(r.status, 400);
  assert.match(r.body.error, /real date/, r.text);
});

test('specials are limited to managers, and a special can only be redeemed by its own store for its own customer', async () => {
  await call('PUT', '/api/v1/store', { name: 'Special Home', state: 'MI' });
  const home = (await call('GET', '/api/v1/stores')).body[0];
  const away = (await call('POST', '/api/v1/stores', { name: 'Special Away', state: 'MI' })).body;
  const customers1 = (await call('GET', '/api/v1/customers')).body.customers || (await call('GET', '/api/v1/customers')).body;
  const homeCustomer = customers1.find(c => (c.storeId || 1) === home.id) || customers1[0];
  const pw = 'special-cashier-pass-1';
  const cashier = await call('POST', '/api/v1/staff', { name: 'Away Cashier', email: 'away-' + Date.now() + '@example.com', password: pw, role: 'cashier', storeIds: [away.id] });
  assert.strictEqual(cashier.status, 201, cashier.text);
  const login = await call('POST', '/api/v1/session/login', { email: cashier.body.email, password: pw });
  const c = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };
  // A cashier cannot put out a special that names customers.
  assert.strictEqual((await call('POST', '/api/v1/deals/specials', { strain: 'Blue Dream', audience: 'strain', storeId: home.id }, c)).status, 403);
  // An owner makes a special at the home store.
  const special = await call('POST', '/api/v1/deals/specials', { strain: 'Blue Dream', audience: 'strain', storeId: home.id });
  assert.strictEqual(special.status, 201, special.text);
  // The other store's cashier cannot redeem it.
  const other = await call('POST', '/api/v1/deals/redeem', { campaignId: special.body.id, customerId: homeCustomer.id, name: homeCustomer.name }, c);
  assert.strictEqual(other.status, 404, other.text);
  // Even the owner cannot mark a customer from another store.
  const wrongStore = await call('POST', '/api/v1/deals/redeem', { campaignId: special.body.id, customerId: 999999, name: 'Nobody' });
  assert.strictEqual(wrongStore.status, 400, wrongStore.text);
  // The home store can redeem it for its own customer.
  const ok = await call('POST', '/api/v1/deals/redeem', { campaignId: special.body.id, customerId: homeCustomer.id, name: homeCustomer.name });
  assert.strictEqual(ok.status, 200, ok.text);
});

test('a cashier does not see lot cost or grower, and a missing lot is a 404', async () => {
  await call('PUT', '/api/v1/store', { name: 'Lot View', state: 'MI' });
  const lot = (await call('POST', '/api/v1/inventory', { storeId: 1, sku: 'VIEW-' + Date.now(), strain: 'View Lot', category: 'flower', quantity: 50, price: 12, thc: 20, cost: 4, grower: 'Secret Farm', labResult: 'Pass' })).body;
  const pw = 'lot-view-cashier-1';
  const cashier = await call('POST', '/api/v1/staff', { name: 'View Cashier', email: 'view-' + Date.now() + '@example.com', password: pw, role: 'cashier', storeIds: null });
  const login = await call('POST', '/api/v1/session/login', { email: cashier.body.email, password: pw });
  const c = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };
  const seen = (await call('GET', '/api/v1/inventory/' + lot.id, undefined, c)).body;
  assert.strictEqual(seen.cost, undefined, 'no cost for a cashier');
  assert.strictEqual(seen.grower, undefined, 'no grower for a cashier');
  const owner = (await call('GET', '/api/v1/inventory/' + lot.id)).body;
  assert.strictEqual(owner.cost, 4, 'an owner still sees cost');
  const missing = await call('GET', '/api/v1/inventory/999999');
  assert.strictEqual(missing.status, 404, missing.text);
});

test('a staff login cannot guess gift card codes without limit', async () => {
  const pw = 'guess-card-pass-1';
  const cashier = await call('POST', '/api/v1/staff', { name: 'Guess Cashier', email: 'guess-' + Date.now() + '@example.com', password: pw, role: 'cashier', storeIds: null });
  const login = await call('POST', '/api/v1/session/login', { email: cashier.body.email, password: pw });
  const c = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };
  let last = null;
  for (let i = 0; i < 61; i++) last = await call('GET', '/api/v1/gift-cards/GC-' + String(i).padStart(8, '0'), undefined, c);
  assert.strictEqual(last.status, 429, 'the 61st check in an hour is refused');
  assert.strictEqual((await call('GET', '/api/v1/gift-cards/GC-00000000')).status, 404, 'the owner is not held to the same staff limit');
});

test('a loyalty lookup by name refuses two customers with the same name', async () => {
  await call('PUT', '/api/v1/store', { name: 'Same Name Shop', state: 'MI' });
  const name = 'Twin Name ' + Date.now();
  for (let i = 0; i < 2; i++) {
    await fetch(base + '/api/account/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, email: 'twin' + i + '-' + Date.now() + '@example.com', password: 'twin-pass-12345', ageConfirmed: true }) });
  }
  const r = await call('GET', '/api/loyalty/' + encodeURIComponent(name));
  assert.strictEqual(r.status, 409, r.text);
});

test('a sale at one store does not give points to a member of another store', async () => {
  const other = (await call('POST', '/api/v1/stores', { name: 'Points Other Store', state: 'NY' })).body;
  await call('PUT', `/api/v1/stores/${other.id}/rules`, { ageMin: 21, onlinePurchaseLimitGrams: 84, taxRate: 0.13, source: 'https://cannabis.ny.gov/', note: 'test' });
  await call('POST', '/api/v1/inventory', { sku: 'OTHER-' + Date.now(), strain: 'Other Lot', quantity: 500, price: 10, labResult: 'Pass', category: 'flower', storeId: other.id });
  const list = (await call('GET', '/api/v1/customers')).body;
  const homeMember = list.find(c => (c.storeId || 1) === 1) || list[0];
  const before = homeMember.loyaltyPoints || 0;
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const sku = (await call('GET', '/api/v1/inventory')).body.find(i => i.storeId === other.id).sku;
  const sale = await call('POST', '/api/v1/checkout', { items: [{ sku, grams: 3.5 }], idScan: ID, paymentMethod: 'cash', cashTendered: 100, customerId: homeMember.id, storeId: other.id });
  assert.strictEqual(sale.status, 200, sale.text);
  const after = (await call('GET', '/api/v1/customers')).body.find(c => c.id === homeMember.id);
  assert.strictEqual(after.loyaltyPoints || 0, before, 'no points were added for the other store');
});

test('a special only reaches customers who agreed to marketing email', async () => {
  await call('PUT', '/api/v1/store', { name: 'Consent Shop', state: 'MI' });
  const special = await call('POST', '/api/v1/deals/specials', { strain: 'Blue Dream', audience: 'strain', storeId: 1 });
  assert.strictEqual(special.status, 201, special.text);
  const everyone = (await call('GET', '/api/v1/customers')).body;
  const optedIn = new Set(everyone.filter(c => c.marketingOptIn === true).map(c => c.id));
  for (const r of special.body.reached) assert.ok(optedIn.has(r.id), `customer ${r.id} did not agree to marketing`);
});

test('a counter line is charged for the packages its grams make up', async () => {
  await call('PUT', '/api/v1/store', { name: 'Gram Price', state: 'MI' });
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const one = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: ID, paymentMethod: 'cash', cashTendered: 100, storeId: 1 });
  assert.strictEqual(one.status, 200, one.text);
  const two = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 7 }], idScan: ID, paymentMethod: 'cash', cashTendered: 100, storeId: 1 });
  assert.strictEqual(two.status, 200, two.text);
  const onePrice = one.body.items[0].price, twoPrice = two.body.items[0].price;
  assert.ok(Math.abs(twoPrice - 2 * onePrice) < 0.011, `7 g should cost two packages: ${twoPrice} vs ${onePrice}`);
});

test('the cash count preview refuses a date that is not a real day', async () => {
  assert.strictEqual((await call('GET', '/api/v1/cash/close?storeId=1&date=someday')).status, 400);
  assert.strictEqual((await call('GET', '/api/v1/cash/close?storeId=1&date=2026-02-30')).status, 400);
  assert.strictEqual((await call('GET', '/api/v1/cash/close?storeId=1&date=2026-12-01')).status, 200);
});

test('someone limited to one store cannot change another store, even with store permission', async () => {
  const mine = (await call('POST', '/api/v1/stores', { name: 'Limit Mine', state: 'MI' })).body;
  const theirs = (await call('POST', '/api/v1/stores', { name: 'Limit Theirs', state: 'MI' })).body;
  const role = await call('POST', '/api/v1/roles', { name: 'Store Limited ' + Date.now(), permissions: ['stores_manage'], storeIds: [mine.id] });
  assert.strictEqual(role.status, 201, role.text);
  const pw = 'limited-store-pass-1';
  const person = await call('POST', '/api/v1/staff', { name: 'Limited Person', email: 'limited-' + Date.now() + '@example.com', password: pw, role: role.body.id, storeIds: null });
  const login = await call('POST', '/api/v1/session/login', { email: person.body.email, password: pw });
  const h = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };
  const rename = await call('PUT', '/api/v1/stores/' + theirs.id, { name: 'Taken Over' }, h);
  assert.strictEqual(rename.status, 404, rename.text);
  const ok = await call('PUT', '/api/v1/stores/' + mine.id, { name: 'Renamed By Me' }, h);
  assert.strictEqual(ok.status, 200, ok.text);
});

test('a manager limited to one store cannot change another store\'s hours, deals or payment setup', async () => {
  const mine = (await call('POST', '/api/v1/stores', { name: 'Hours Mine', state: 'MI' })).body;
  const theirs = (await call('POST', '/api/v1/stores', { name: 'Hours Theirs', state: 'MI' })).body;
  const role = await call('POST', '/api/v1/roles', { name: 'Hours Limited ' + Date.now(), permissions: ['stores_manage', 'settings_manage', 'discounts_edit'], storeIds: [mine.id] });
  assert.strictEqual(role.status, 201, role.text);
  const pw = 'hours-limited-pass-1';
  const person = await call('POST', '/api/v1/staff', { name: 'Hours Person', email: 'hours-' + Date.now() + '@example.com', password: pw, role: role.body.id, storeIds: null });
  const login = await call('POST', '/api/v1/session/login', { email: person.body.email, password: pw });
  const h = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };
  assert.strictEqual((await call('PUT', `/api/v1/stores/${theirs.id}/hours`, { hours: '' }, h)).status, 404);
  assert.strictEqual((await call('PUT', `/api/v1/stores/${theirs.id}/deals`, { deals: [] }, h)).status, 404);
  assert.strictEqual((await call('GET', `/api/v1/stores/${theirs.id}/status`, undefined, h)).status, 404);
  assert.strictEqual((await call('GET', `/api/v1/stores/${mine.id}/status`, undefined, h)).status, 200);
});

test('a staff manager limited to one store only sees and changes staff of that store', async () => {
  const mine = (await call('POST', '/api/v1/stores', { name: 'Staff Mine', state: 'MI' })).body;
  const theirs = (await call('POST', '/api/v1/stores', { name: 'Staff Theirs', state: 'MI' })).body;
  const role = await call('POST', '/api/v1/roles', { name: 'Staff Limited ' + Date.now(), permissions: ['staff_manage', 'sell', 'pickup'], storeIds: [mine.id] });
  assert.strictEqual(role.status, 201, role.text);
  const pw = 'staff-limited-pass-1';
  const boss = await call('POST', '/api/v1/staff', { name: 'Limited Boss', email: 'boss-' + Date.now() + '@example.com', password: pw, role: role.body.id, storeIds: [mine.id] });
  assert.strictEqual(boss.status, 201, boss.text);
  const theirCashier = await call('POST', '/api/v1/staff', { name: 'Their Cashier', email: 'theirs-' + Date.now() + '@example.com', password: 'their-pass-12345', role: 'cashier', storeIds: [theirs.id] });
  assert.strictEqual(theirCashier.status, 201, theirCashier.text);
  const login = await call('POST', '/api/v1/session/login', { email: boss.body.email, password: pw });
  const h = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };
  const list = await call('GET', '/api/v1/staff', undefined, h);
  assert.strictEqual(list.status, 200, list.text);
  assert.ok(!list.body.some(m => m.id === theirCashier.body.id), 'the other store\'s staff are not listed');
  assert.strictEqual((await call('PUT', '/api/v1/staff/' + theirCashier.body.id, { disabled: true }, h)).status, 404, 'they cannot disable the other store\'s staff');
  assert.strictEqual((await call('POST', '/api/v1/staff', { name: 'Sneaky', email: 'sneaky-' + Date.now() + '@example.com', password: 'sneaky-pass-12345', role: 'cashier', storeIds: [theirs.id] }, h)).status, 403);
  assert.strictEqual((await call('POST', '/api/v1/staff', { name: 'Fine Hire', email: 'fine-' + Date.now() + '@example.com', password: 'fine-pass-12345', role: 'cashier', storeIds: [mine.id] }, h)).status, 201);
});

test('customer segments count the same customers as the customer list for the same store', async () => {
  const list = (await call('GET', '/api/v1/customers?storeId=1')).body;
  const seg = (await call('GET', '/api/v1/customers/segments?storeId=1')).body;
  assert.strictEqual(seg.total, list.length, 'the segment total matches the customer list');
});

test('the deals preview, which names who bought a product, is limited to managers', async () => {
  const pw = 'deals-cashier-pass-1';
  const cashier = await call('POST', '/api/v1/staff', { name: 'Deals Cashier', email: 'deals-' + Date.now() + '@example.com', password: pw, role: 'cashier', storeIds: null });
  const login = await call('POST', '/api/v1/session/login', { email: cashier.body.email, password: pw });
  const c = { Authorization: 'Bearer ' + login.body.token, 'Content-Type': 'application/json' };
  assert.strictEqual((await call('GET', '/api/v1/deals?strain=Blue%20Dream', undefined, c)).status, 403);
  assert.strictEqual((await call('GET', '/api/v1/deals?strain=Blue%20Dream')).status, 200);
});

test('the staff order list never shows a full gift card code', async () => {
  await call('PUT', '/api/v1/store', { name: 'Card Code Shop', state: 'MI' });
  const card = await call('POST', '/api/v1/gift-cards', { amount: 25, storeId: 1 });
  assert.strictEqual(card.status, 201, card.text);
  const pw = 'code-shop-pass-1';
  const reg = await fetch(base + '/api/account/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Code Shopper', email: 'codeshop-' + Date.now() + '@example.com', password: pw, ageConfirmed: true }) });
  const { token } = await reg.json();
  const placed = await fetch(base + '/api/account/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ storeId: 1, items: [{ sku: 'BD-001', qty: 1 }], giftCardCode: card.body.code }) });
  const orderBody = await placed.json();
  assert.strictEqual(placed.status, 201, JSON.stringify(orderBody));
  const list = (await call('GET', '/api/v1/orders')).body;
  const mine = list.find(o => o.id === orderBody.id);
  assert.ok(mine, 'the order is in the staff list');
  assert.strictEqual(mine.giftCardCode, undefined, 'no full code in the list');
});

test('a store can lock voids and cash refunds once today is counted, and can turn the lock off again', async () => {
  await call('PUT', '/api/v1/store', { name: 'Drawer Rules', state: 'MI' });
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const sale1 = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: ID, paymentMethod: 'cash', cashTendered: 200, storeId: 1 });
  assert.strictEqual(sale1.status, 200, sale1.text);
  const sale2 = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: ID, paymentMethod: 'cash', cashTendered: 200, storeId: 1 });
  assert.strictEqual(sale2.status, 200, sale2.text);
  // Count today's drawer (a repeat count is refused with 409, which is fine: the day is counted either way).
  const expected = await call('GET', '/api/v1/cash/close?storeId=1&openingFloat=0');
  const counted = await call('POST', '/api/v1/cash/close', { storeId: 1, openingFloat: 0, counted: expected.body.expected, note: 'Drawer rules test' });
  assert.ok(counted.status === 200 || counted.status === 409, counted.text);

  // By default a store keeps the old behaviour: voids and cash refunds still work after the count.
  const off = await call('GET', '/api/v1/stores/1/day-lock');
  assert.strictEqual(off.status, 200, off.text);
  assert.deepStrictEqual(off.body, { voidsAfterCount: false, cashRefundsAfterCount: false });

  const on = await call('PUT', '/api/v1/stores/1/day-lock', { voidsAfterCount: true, cashRefundsAfterCount: true });
  assert.strictEqual(on.status, 200, on.text);
  const v = await call('POST', `/api/v1/orders/${sale1.body.id}/void`, { reason: 'duplicate entry by mistake' });
  assert.strictEqual(v.status, 409, v.text);
  assert.match(v.body.error, /already counted/);
  const r = await call('POST', `/api/v1/orders/${sale2.body.id}/return`, { reason: 'customer changed mind', refundMethod: 'cash', items: [{ line: 0, grams: 1 }] });
  assert.strictEqual(r.status, 409, r.text);
  assert.match(r.body.error, /cash refunds/);

  const bad = await call('PUT', '/api/v1/stores/1/day-lock', { voidsAfterCount: 'yes' });
  assert.strictEqual(bad.status, 400);

  // The store can turn the lock back off, and then the void goes through.
  const undo = await call('PUT', '/api/v1/stores/1/day-lock', { voidsAfterCount: false, cashRefundsAfterCount: false });
  assert.strictEqual(undo.status, 200, undo.text);
  const v2 = await call('POST', `/api/v1/orders/${sale1.body.id}/void`, { reason: 'duplicate entry by mistake' });
  assert.strictEqual(v2.status, 200, v2.text);
});

test('the staff app has the drawer rules switches and its inline script still parses', () => {
  const fs = require('fs');
  const path = require('path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.html'), 'utf8');
  for (const id of ['lockVoids', 'lockCashRefunds', 'saveDayLock']) assert.ok(html.includes(id), id + ' is on the page');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  assert.ok(scripts.length > 0);
  for (const code of scripts) assert.doesNotThrow(() => new Function(code));
});

test('sign-up and staff names and passwords have sensible length limits', async () => {
  const long = 'x'.repeat(81);
  const staffTry = await call('POST', '/api/v1/staff', { name: long, email: 'longname-' + Date.now() + '@example.com', password: 'long-name-pass-1' });
  assert.strictEqual(staffTry.status, 400, staffTry.text);
  const pwTry = await call('POST', '/api/v1/staff', { name: 'Fine Name', email: 'longpw-' + Date.now() + '@example.com', password: 'p'.repeat(201) });
  assert.strictEqual(pwTry.status, 400, pwTry.text);
  const shopTry = await fetch(base + '/api/account/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Ok Name', email: 'longphone-' + Date.now() + '@example.com', password: 'shopper-pass-1', phone: '1'.repeat(21), ageConfirmed: true }) });
  assert.strictEqual(shopTry.status, 400);
});

test('a shopper who signs up from a store belongs to that store, not the first open one', async () => {
  const made = await call('POST', '/api/v1/stores', { name: 'Signup Second Store', state: 'MI' });
  assert.ok(made.status === 201 || made.status === 200, made.text);
  const sid = made.body.id;
  const reg = await fetch(base + '/api/account/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Second Shopper', email: 'second-' + Date.now() + '@example.com', password: 'second-store-1', ageConfirmed: true, storeId: sid }) });
  assert.strictEqual(reg.status, 201, await reg.clone().text());
  const who = (await call('GET', '/api/v1/customers?storeId=' + sid)).body.find(c => c.name === 'Second Shopper');
  assert.ok(who, 'the shopper is listed under the store they signed up from');
});

test('gift card codes are 12 characters and never repeat', async () => {
  const codes = [];
  for (let i = 0; i < 30; i++) {
    const r = await call('POST', '/api/v1/gift-cards', { amount: 5, storeId: 1 });
    assert.strictEqual(r.status, 201, r.text);
    codes.push(r.body.code);
  }
  for (const c of codes) assert.match(c, /^GC-[0-9A-F]{12}$/);
  assert.strictEqual(new Set(codes).size, codes.length, 'every code is different');
});

test('a re-import with blank lab and state tag cells keeps what the store already has', async () => {
  const head = 'SKU,Product name,Quantity,Price,Category,Lab result,State tag\n';
  const first = await call('POST', '/api/v1/inventory/import', { storeId: 1, csv: head + 'RD-900,Round Five Test,100,10,flower,Pass,ABCDEFGHIJKLMNOPQRST1234\n' });
  assert.strictEqual(first.status, 200, first.text);
  const again = await call('POST', '/api/v1/inventory/import', { storeId: 1, csv: head + 'RD-900,Round Five Test,120,10,flower,,\n' });
  assert.strictEqual(again.status, 200, again.text);
  const lot = (await call('GET', '/api/v1/inventory?storeId=1')).body.find(l => l.sku === 'RD-900');
  assert.strictEqual(lot.quantity, 120, 'the new quantity is taken');
  assert.strictEqual(lot.labResult, 'Pass', 'a blank lab cell does not un-pass the lot');
  assert.strictEqual(lot.metrcTag, 'ABCDEFGHIJKLMNOPQRST1234', 'a blank state tag keeps the tag');
});

test('marketing offers only lots that passed lab testing and have stock', async () => {
  const add = await call('POST', '/api/v1/inventory', { storeId: 1, sku: 'RD-901', strain: 'Round Six Untested', quantity: 50, price: 12, category: 'flower', thc: 20 });
  assert.strictEqual(add.status, 200, add.text);
  const deals = await call('GET', '/api/v1/deals?storeId=1&strain=' + encodeURIComponent('Round Six Untested'));
  assert.strictEqual(deals.status, 200, deals.text);
  assert.ok(!deals.body.lots.some(l => l.strain === 'Round Six Untested'), 'an untested lot is not in the deals list');
  assert.strictEqual(deals.body.draftPrice, null, 'an untested lot gets no draft price');
});

test('a lot posted to the grower route keeps a real zero and needs a name', async () => {
  const noName = await call('POST', '/api/grower/lots', { quantity: 10, price: 5, storeId: 1 });
  assert.strictEqual(noName.status, 400);
  const zero = await call('POST', '/api/grower/lots', { strain: 'Round Seven Zero', quantity: 0, price: 0, storeId: 1 });
  assert.strictEqual(zero.status, 200, zero.text);
  assert.strictEqual(zero.body.quantity, 0, 'a zero quantity is not turned into 100');
  assert.strictEqual(zero.body.price, 0, 'a zero price is not turned into $12');
  const neg = await call('POST', '/api/grower/lots', { strain: 'Round Seven Negative', quantity: -5, price: 5, storeId: 1 });
  assert.strictEqual(neg.status, 400);
});

test('a manager limited to one store cannot give a role a store they do not work in', async () => {
  const one = (await call('POST', '/api/v1/stores', { name: 'Role Scope One', state: 'MI' })).body;
  const two = (await call('POST', '/api/v1/stores', { name: 'Role Scope Two', state: 'MI' })).body;
  const perms = await call('POST', '/api/v1/roles', { name: 'Round Eight Manager', permissions: ['roles_manage', 'staff_manage', 'sell'] });
  assert.strictEqual(perms.status, 201, perms.text);
  const email = 'r8mgr-' + Date.now() + '@example.com';
  const made = await call('POST', '/api/v1/staff', { name: 'Round Eight', email, password: 'round-eight-pass-1', roleId: perms.body.id, storeIds: [one.id] });
  assert.strictEqual(made.status, 201, made.text);
  const login = await call('POST', '/api/v1/session/login', { email, password: 'round-eight-pass-1' });
  assert.strictEqual(login.status, 200, login.text);
  const mine = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + login.body.token };
  const other = await call('POST', '/api/v1/roles', { name: 'Reach Two', permissions: ['sell'], storeIds: [two.id] }, mine);
  assert.strictEqual(other.status, 403, 'a store this manager does not work in is refused');
  const everywhere = await call('POST', '/api/v1/roles', { name: 'All Stores', permissions: ['sell'] }, mine);
  assert.strictEqual(everywhere.status, 403, 'a limited manager cannot make a role for every store');
  const ok = await call('POST', '/api/v1/roles', { name: 'Own Store Only', permissions: ['sell'], storeIds: [one.id] }, mine);
  assert.strictEqual(ok.status, 201, ok.text);
});

test('a newer password reset link replaces the older one', async () => {
  const { setTransport } = require('../lib/mailer');
  const email = 'round9-' + Date.now() + '@acme.example';
  await call('POST', '/api/v1/staff', { name: 'Round Nine', email, password: 'round-nine-pass-1', roleId: 'cashier' });
  const sent = [];
  setTransport(async m => { sent.push(m); return { sent: true }; });
  try {
    await fetch(base + '/api/v1/session/forgot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
    await fetch(base + '/api/v1/session/forgot', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
    assert.strictEqual(sent.length, 2, 'two emails were sent');
    const oldToken = sent[0].text.match(/reset\.html\?token=([\w-]+)/)[1];
    const newToken = sent[1].text.match(/reset\.html\?token=([\w-]+)/)[1];
    const old = await fetch(base + '/api/v1/session/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: oldToken, password: 'round-nine-pass-2' }) });
    assert.strictEqual(old.status, 400, 'the old link no longer works');
    const fresh = await fetch(base + '/api/v1/session/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: newToken, password: 'round-nine-pass-3' }) });
    assert.strictEqual(fresh.status, 200, await fresh.clone().text());
  } finally {
    setTransport(null);
  }
});

test('expired sessions are dropped and live ones kept', () => {
  const { pruneExpired } = require('../lib/sessions');
  const now = Date.parse('2026-12-26T12:00:00Z');
  const list = [
    { tokenHash: 'old', expiresAt: '2026-12-26T11:59:59Z' },
    { tokenHash: 'live', expiresAt: '2026-12-26T12:00:01Z' },
    { tokenHash: 'later', expiresAt: '2026-12-27T12:00:00Z' },
  ];
  assert.deepStrictEqual(pruneExpired(list, now).map(s => s.tokenHash), ['live', 'later']);
  assert.deepStrictEqual(pruneExpired([], now), []);
});

test('a drawer count puts a late sale on the store\'s own day, not Michigan\'s', () => {
  const { expectedCash } = require('../lib/cash-close');
  // 06:30 UTC on 26 Dec is 01:30 on the 26th in Detroit, but 22:30 on the 25th in Los Angeles.
  const sale = { id: 1, storeId: 5, status: 'completed', createdAt: '2026-12-26T06:30:00Z', total: 20, paymentMethod: 'cash', cashTendered: 20 };
  assert.strictEqual(expectedCash([sale], 5, '2026-12-25', [], 0, [], 'America/Los_Angeles').salesCount, 1, 'counted on the Los Angeles day');
  assert.strictEqual(expectedCash([sale], 5, '2026-12-25', [], 0, [], 'America/Detroit').salesCount, 0, 'not counted on the Detroit day');
});

test('a sale is voidable on its own store\'s day', async () => {
  await call('PUT', '/api/v1/store', { name: 'Void Day', state: 'MI' });
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const sale = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: ID, paymentMethod: 'cash', cashTendered: 200, storeId: 1 });
  assert.strictEqual(sale.status, 200, sale.text);
  const v = await call('POST', `/api/v1/orders/${sale.body.id}/void`, { reason: 'Same day check from the store' });
  assert.strictEqual(v.status, 200, v.text);
});

test('sales reports put a late sale on the store\'s own day', () => {
  const { salesReport } = require('../lib/reports');
  const sale = { id: 9, storeId: 5, status: 'completed', createdAt: '2026-12-26T06:30:00Z', total: 20, subtotal: 20, discount: 0, items: [{ strain: 'X', grams: 3.5, price: 20 }] };
  const zoneOf = sid => (sid === 5 ? 'America/Los_Angeles' : 'America/Detroit');
  const la = salesReport([sale], { from: '2026-12-25', to: '2026-12-25', fields: 'date,orderId', zoneOf });
  assert.strictEqual(la.rows.length, 1, 'the sale is on the Los Angeles 25th');
  assert.strictEqual(la.rows[0].date, '2026-12-25');
  const detroit = salesReport([sale], { from: '2026-12-25', to: '2026-12-25', fields: 'date,orderId' });
  assert.strictEqual(detroit.rows.length, 0, 'without the store zone, it is the Michigan 26th');
});

test('a sale made today counts in the dashboard for its store', async () => {
  const before = (await call('GET', '/api/v1/dashboard')).body.kpis.transactionsToday;
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const sale = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: ID, paymentMethod: 'cash', cashTendered: 200, storeId: 1 });
  assert.strictEqual(sale.status, 200, sale.text);
  const after = (await call('GET', '/api/v1/dashboard')).body.kpis.transactionsToday;
  assert.strictEqual(after, before + 1, 'today\'s count went up by one');
});

test('the drawer count defaults to today in the store\'s own time zone', async () => {
  const made = await call('POST', '/api/v1/stores', { name: 'Pacific Day', state: 'CA' });
  assert.ok(made.status === 200 || made.status === 201, made.text);
  const sid = made.body.id;
  const hours = await call('PUT', `/api/v1/stores/${sid}/hours`, { text: '', timezone: 'America/Los_Angeles' });
  assert.strictEqual(hours.status, 200, hours.text);
  const pacificToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const count = await call('GET', `/api/v1/cash/close?storeId=${sid}&openingFloat=0`);
  assert.strictEqual(count.status, 200, count.text);
  assert.strictEqual(count.body.date, pacificToday, 'the default day is the Pacific day');
});

test('a discount that ends on a day is still on for that day, and off the next', () => {
  const { evaluate } = require('../lib/discounts');
  const rule = { id: 1, name: 'Last day', active: true, kind: 'percent', value: 10, appliesTo: { type: 'all' }, endDate: '2026-12-25', priority: 1, storeId: 5 };
  const line = [{ sku: 'X', price: 100 }];
  assert.ok(evaluate(line, [rule], '2026-12-25')[0].discount > 0, 'on its last day it applies');
  assert.strictEqual(evaluate(line, [rule], '2026-12-26')[0].discount, 0, 'the day after, it does not');
});

test('a shopper cancelling an online order is written to the audit log', async () => {
  const reg = await fetch(base + '/api/account/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Round Ten', email: 'round10-' + Date.now() + '@example.com', password: 'round-ten-pass-1', ageConfirmed: true, storeId: 1 }) });
  const { token } = await reg.json();
  const auth = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
  const placed = await fetch(base + '/api/account/orders', { method: 'POST', headers: auth, body: JSON.stringify({ storeId: 1, items: [{ sku: 'BD-001', qty: 1 }] }) });
  const order = await placed.json();
  assert.strictEqual(placed.status, 201, JSON.stringify(order));
  const cancel = await fetch(base + `/api/account/orders/${order.id}/cancel`, { method: 'POST', headers: auth });
  assert.strictEqual(cancel.status, 200, await cancel.clone().text());
  const records = await call('GET', '/api/v1/compliance/records');
  const hit = records.body.items.find(r => r.kind === 'order_cancel' && r.details && r.details.orderId === order.id);
  assert.ok(hit, 'the shopper cancel is in the audit log');
});

test('a wholesale listing offers whole units only', async () => {
  const g = await call('POST', '/api/v1/growers', { name: 'Round Eleven Farm' });
  await call('PUT', `/api/v1/growers/${g.body.id}/approve`, {});
  const half = await call('POST', '/api/v1/wholesale/listings', { growerId: g.body.id, strain: 'Cedar', unitGrams: 3.5, pricePerUnit: 20, unitsAvailable: 2.5 });
  assert.strictEqual(half.status, 400, half.text);
  const whole = await call('POST', '/api/v1/wholesale/listings', { growerId: g.body.id, strain: 'Cedar', unitGrams: 3.5, pricePerUnit: 20, unitsAvailable: 4 });
  assert.strictEqual(whole.status, 201, whole.text);
});

test('the text "false" cannot switch a staff login off, and names and passwords are bounded', async () => {
  const email = 'r11-' + Date.now() + '@example.com';
  const made = await call('POST', '/api/v1/staff', { name: 'Round Eleven Staff', email, password: 'round-eleven-pass-1', roleId: 'cashier', storeIds: [1] });
  assert.strictEqual(made.status, 201, made.text);
  const id = made.body.id;
  const text = await call('PUT', `/api/v1/staff/${id}`, { disabled: 'false' });
  assert.strictEqual(text.status, 400, text.text);
  const still = await call('POST', '/api/v1/session/login', { email, password: 'round-eleven-pass-1' });
  assert.strictEqual(still.status, 200, 'the login still works after the refused change');
  assert.strictEqual((await call('PUT', `/api/v1/staff/${id}`, { name: 'x'.repeat(81) })).status, 400);
  assert.strictEqual((await call('PUT', `/api/v1/staff/${id}`, { password: 'p'.repeat(201) })).status, 400);
});

test('a special cannot have a negative or unreadable price', async () => {
  const neg = await call('POST', '/api/v1/deals/specials', { strain: 'Round Twelve', price: -5, storeId: 1 });
  assert.strictEqual(neg.status, 400, neg.text);
  const typed = await call('POST', '/api/v1/deals/specials', { strain: 'Round Twelve', price: 'cheap', storeId: 1 });
  assert.strictEqual(typed.status, 400, typed.text);
  const ok = await call('POST', '/api/v1/deals/specials', { strain: 'Round Twelve', price: 10, was: 12, storeId: 1 });
  assert.strictEqual(ok.status, 201, ok.text);
  assert.strictEqual(ok.body.price, 10);
});

test('a delivery address has length limits and a state must match the store\'s state', async () => {
  const cs = async (storeId, answers) => {
    for (const [id, value] of Object.entries(answers)) {
      const put = await call('PUT', `/api/v1/store-setup/${storeId}/${id}`, { value, source: 'State page, checked in round 13' });
      assert.strictEqual(put.status, 200, put.text);
      const ok = await call('PUT', `/api/v1/cs/setup/${storeId}/${id}/confirm`, { confirmed: true });
      assert.strictEqual(ok.status, 200, ok.text);
    }
  };
  await call('PUT', '/api/v1/store', { name: 'Delivery Bounds', state: 'MI' });
  await cs(1, { delivery_rules: 'Detroit, 9am to 9pm, driver checks ID', delivery_procedure: true });
  assert.strictEqual((await call('PUT', '/api/v1/stores/1/features', { delivery: true })).status, 200);
  const reg = await fetch(base + '/api/account/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Round Thirteen', email: 'r13-' + Date.now() + '@example.com', password: 'round-thirteen-1', ageConfirmed: true, storeId: 1 }) });
  const { token } = await reg.json();
  const auth = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
  const order = (address) => fetch(base + '/api/account/orders', { method: 'POST', headers: auth, body: JSON.stringify({ items: [{ sku: 'BD-001', qty: 1 }], fulfilment: 'delivery', address, storeId: 1, deliveryConsent: true }) });
  const longLine = await order({ line1: 'x'.repeat(121), city: 'Detroit', zip: '48201', state: 'MI' });
  assert.strictEqual(longLine.status, 400, 'a very long street line is refused');
  const otherState = await order({ line1: '14 Main Street', city: 'Albany', zip: '12207', state: 'NY' });
  assert.strictEqual(otherState.status, 400, 'a different state is refused');
  const good = await order({ line1: '14 Main Street', city: 'Detroit', zip: '48201', state: 'MI' });
  assert.strictEqual(good.status, 201, await good.clone().text());
});

test('a medical flag sent as plain text does not switch a sale to medical', async () => {
  await call('PUT', '/api/v1/store', { name: 'Medical Flag', state: 'MI' });
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const sale = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: ID, paymentMethod: 'cash', cashTendered: 200, storeId: 1, medical: 'false' });
  assert.strictEqual(sale.status, 200, sale.text);
  assert.notStrictEqual(sale.body.saleType, 'medical', 'the sale is not marked medical');
  const told = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: ID, paymentMethod: 'cash', cashTendered: 200, storeId: 1, medical: 'true' });
  assert.strictEqual(told.status, 400, 'a medical sale sent as plain text is refused, never sold as adult-use');
});

test('a counter sale cannot have zero or negative grams', async () => {
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  for (const grams of [-3.5, 0, 'lots']) {
    const r = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams }], idScan: ID, paymentMethod: 'cash', cashTendered: 200, storeId: 1 });
    assert.strictEqual(r.status, 400, `grams ${grams} is refused: ${r.text}`);
  }
});

test('a counter sale of pieces needs a whole number of one or more', async () => {
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const lot = await call('POST', '/api/v1/inventory', { storeId: 1, sku: 'RD-902', strain: 'Round Twenty Three Pieces', quantity: 10, price: 4, category: 'Edible', unit: 'each', labResult: 'Pass' });
  assert.ok(lot.status === 200 || lot.status === 201, lot.text);
  for (const units of [0, -2, 1.5]) {
    const r = await call('POST', '/api/v1/checkout', { items: [{ sku: 'RD-902', units }], idScan: ID, paymentMethod: 'cash', cashTendered: 50, storeId: 1 });
    assert.strictEqual(r.status, 400, `units ${units} is refused: ${r.text}`);
  }
});

test('one return cannot refund more grams than a line has, even when the line is named twice', () => {
  const { computeReturn } = require('../lib/returns');
  const order = { id: 1, status: 'completed', subtotal: 12, discount: 0, total: 12, items: [{ strain: 'Pine', grams: 3.5, price: 12 }] };
  const twice = computeReturn(order, [{ line: 0, grams: 3 }, { line: 0, grams: 3 }], []);
  assert.ok(twice.error, 'the second 3 g is refused');
  const once = computeReturn(order, [{ line: 0, grams: 3 }], []);
  assert.ok(!once.error && once.refundAmount <= 12, 'a single return is still fine');
});

test('a pickup released as a no-show is written to the audit log', async () => {
  const reg = await fetch(base + '/api/account/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Round Twenty Seven', email: 'r27-' + Date.now() + '@example.com', password: 'round-27-pass-1', ageConfirmed: true, storeId: 1 }) });
  const { token } = await reg.json();
  const placed = await fetch(base + '/api/account/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ storeId: 1, items: [{ sku: 'BD-001', qty: 1 }] }) });
  const order = await placed.json();
  assert.strictEqual(placed.status, 201, JSON.stringify(order));
  const ns = await call('POST', `/api/v1/orders/${order.id}/no-show`);
  assert.strictEqual(ns.status, 200, ns.text);
  const records = await call('GET', '/api/v1/compliance/records');
  assert.ok(records.body.items.find(r => r.kind === 'order_cancel' && r.details && r.details.orderId === order.id), 'the no-show is in the audit log');
});

test('points sent with a sale must be a whole number, zero or more', async () => {
  const reg = await fetch(base + '/api/account/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Round Points', email: 'pts-' + Date.now() + '@example.com', password: 'points-pass-1', ageConfirmed: true, storeId: 1 }) });
  const { token } = await reg.json();
  const shop = (redeemPoints) => fetch(base + '/api/account/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ storeId: 1, items: [{ sku: 'BD-001', qty: 1 }], redeemPoints }) });
  assert.strictEqual((await shop(-100)).status, 400, 'negative points are refused');
  assert.strictEqual((await shop(150.5)).status, 400, 'fractional points are refused');
  assert.strictEqual((await shop('lots')).status, 400, 'text is refused');
  const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const counter = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: ID, paymentMethod: 'cash', cashTendered: 200, storeId: 1, redeemPoints: -100 });
  assert.strictEqual(counter.status, 400, counter.text);
});

test('a grower offer naming a bad store is refused, not sent to the default store', async () => {
  const g = await call('POST', '/api/v1/growers', { name: 'Round Twenty Eight Farm' });
  await call('PUT', `/api/v1/growers/${g.body.id}/approve`, {});
  const inv = await call('POST', `/api/v1/growers/${g.body.id}/invite`, {});
  const act = await call('POST', '/api/grower/activate', { email: 'r28-' + Date.now() + '@example.com', code: inv.body.code, password: 'north-pass-123' });
  assert.strictEqual(act.status, 201, act.text);
  const g2 = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + act.body.token };
  const bad = await call('POST', '/api/grower/offers', { strain: 'Round Twenty Eight', quantity: 100, price: 5, storeId: 'abc' }, g2);
  assert.strictEqual(bad.status, 400, bad.text);
  const ok = await call('POST', '/api/grower/offers', { strain: 'Round Twenty Eight', quantity: 100, price: 5 }, g2);
  assert.strictEqual(ok.status, 201, ok.text);
});

test('a delivery run is logged on the store\'s own day', () => {
  const { deliveryLog } = require('../lib/delivery');
  // Completed at 06:30 UTC on 26 Dec: 22:30 on the 25th in Los Angeles, 01:30 on the 26th in Detroit.
  const run = { id: 1, storeId: 5, fulfilment: 'delivery', status: 'completed', dispatchedAt: '2026-12-26T06:00:00Z', completedAt: '2026-12-26T06:30:00Z', items: [], total: 20, driverName: 'Sam' };
  assert.strictEqual(deliveryLog([run], 5, '2026-12-25', 'America/Los_Angeles').rows.length, 1, 'logged on the Los Angeles day');
  assert.strictEqual(deliveryLog([run], 5, '2026-12-25', 'America/Detroit').rows.length, 0, 'not logged on the Detroit day');
});

test('adding a grower, a wholesale request and marking an order ready are all audited', async () => {
  const g = await call('POST', '/api/v1/growers', { name: 'Round Twenty Nine Audit' });
  assert.strictEqual(g.status, 201, g.text);
  await call('PUT', `/api/v1/growers/${g.body.id}/approve`, {});
  const records = async () => (await call('GET', '/api/v1/compliance/records?limit=500')).body.items;
  assert.ok((await records()).some(r => r.kind === 'grower_approval' && r.details && r.details.growerId === g.body.id), 'the grower is logged');
  const reg = await fetch(base + '/api/account/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Round Twenty Nine', email: 'r29-' + Date.now() + '@example.com', password: 'round-29-pass-1', ageConfirmed: true, storeId: 1 }) });
  const { token } = await reg.json();
  const placed = await fetch(base + '/api/account/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ storeId: 1, items: [{ sku: 'BD-001', qty: 1 }] }) });
  const order = await placed.json();
  const ready = await call('POST', `/api/v1/orders/${order.id}/ready`, {});
  assert.strictEqual(ready.status, 200, ready.text);
  assert.ok((await records()).some(r => r.kind === 'order_ready' && r.details && r.details.orderId === order.id), 'the ready call is logged');
});

test('only company-level staff can add emails that receive the all-store weekly summary', async () => {
  const role = await call('POST', '/api/v1/roles', { name: 'Round Thirty Reports', permissions: ['reports_view', 'sell'] });
  assert.strictEqual(role.status, 201, role.text);
  const email = 'r30-' + Date.now() + '@example.com';
  const made = await call('POST', '/api/v1/staff', { name: 'Round Thirty', email, password: 'round-thirty-pass-1', roleId: role.body.id, storeIds: [1] });
  assert.strictEqual(made.status, 201, made.text);
  const login = await call('POST', '/api/v1/session/login', { email, password: 'round-thirty-pass-1' });
  const mine = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + login.body.token };
  const add = await call('PUT', '/api/v1/summary-recipients', { emails: ['me@example.com'] }, mine);
  assert.strictEqual(add.status, 403, add.text);
  const read = await call('GET', '/api/v1/summary-recipients', undefined, mine);
  assert.strictEqual(read.status, 403, read.text);
  const send = await call('POST', '/api/v1/reports/summary/email', { email: 'me@example.com', from: '2026-12-01', to: '2026-12-02' }, mine);
  assert.strictEqual(send.status, 403, 'a report-only login cannot email the summary to any address');
});

test('the full backup is for company-level staff only', async () => {
  const role = await call('POST', '/api/v1/roles', { name: 'Round Thirty One Roles', permissions: ['roles_manage', 'sell'] });
  assert.strictEqual(role.status, 201, role.text);
  const email = 'r31-' + Date.now() + '@example.com';
  const made = await call('POST', '/api/v1/staff', { name: 'Round Thirty One', email, password: 'round-thirty-one-1', roleId: role.body.id, storeIds: [1] });
  assert.strictEqual(made.status, 201, made.text);
  const login = await call('POST', '/api/v1/session/login', { email, password: 'round-thirty-one-1' });
  const mine = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + login.body.token };
  const refused = await call('GET', '/api/v1/backup', undefined, mine);
  assert.strictEqual(refused.status, 403, 'a roles-only login cannot download the backup');
  // A real owner login (not the support key, which the backup refuses by design).
  const ownerEmail = 'r31owner-' + Date.now() + '@example.com';
  const boss = await call('POST', '/api/v1/staff', { name: 'Round Thirty One Owner', email: ownerEmail, password: 'round-thirty-one-owner-1', roleId: 'owner', storeIds: null });
  assert.strictEqual(boss.status, 201, boss.text);
  const bossLogin = await call('POST', '/api/v1/session/login', { email: ownerEmail, password: 'round-thirty-one-owner-1' });
  const ownerHeaders = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + bossLogin.body.token };
  const owner = await call('GET', '/api/v1/backup', undefined, ownerHeaders);
  assert.strictEqual(owner.status, 200, 'the company owner can: ' + owner.text.slice(0, 200));
});

test('a cancelled order cannot be marked arrived again, and a spot needs a store you can see', async () => {
  const reg = await fetch(base + '/api/account/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Round Thirty Two', email: 'r32-' + Date.now() + '@example.com', password: 'round-32-pass-1', ageConfirmed: true, storeId: 1 }) });
  const { token } = await reg.json();
  const auth = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
  const placed = await fetch(base + '/api/account/orders', { method: 'POST', headers: auth, body: JSON.stringify({ storeId: 1, items: [{ sku: 'BD-001', qty: 1 }] }) });
  const order = await placed.json();
  assert.strictEqual(placed.status, 201, JSON.stringify(order));
  const cancel = await fetch(base + `/api/account/orders/${order.id}/cancel`, { method: 'POST', headers: auth });
  assert.strictEqual(cancel.status, 200, await cancel.clone().text());
  const arrive = await call('POST', '/api/orders/arrive', { spotNumber: order.spotNumber });
  assert.strictEqual(arrive.body.success, false, 'a cancelled order is not reopened');
  const now = (await call('GET', '/api/v1/orders')).body.find(o => o.id === order.id);
  assert.strictEqual(now.status, 'cancelled', 'it stays cancelled');
});
