const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

// Configure env before loading the server.
process.env.ADMIN_TOKEN = 'test-admin-token';
// The existing sale tests run before any state rules are confirmed. The gate has its own test below.
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { app } = require('../server');
const { encryptSecret, decryptSecret } = require('../lib/secrets');

let server, base;
before(() => new Promise(resolve => {
  server = app.listen(0, () => {
    base = `http://127.0.0.1:${server.address().port}`;
    resolve();
  });
}));
after(() => new Promise(resolve => server.close(resolve)));

const json = (method, path, body, headers = {}) => fetch(base + path, {
  method,
  headers: { 'Content-Type': 'application/json', ...headers },
  body: body === undefined ? undefined : JSON.stringify(body),
}).then(async r => ({ status: r.status, body: await r.json() }));

const admin = { 'X-Admin-Token': 'test-admin-token' };
const stock = async sku => (await json('GET', '/api/v1/inventory', undefined, admin)).body.find(i => i.sku === sku).quantity;

// ---------- secrets ----------
test('encrypt/decrypt round-trips and never stores plaintext', () => {
  const token = encryptSecret('super-secret-key');
  assert.ok(!token.includes('super-secret-key'));
  assert.strictEqual(decryptSecret(token), 'super-secret-key');
});

// ---------- privacy: staff-only data ----------
test('customer phone numbers and orders are not public', async () => {
  assert.strictEqual((await json('GET', '/api/v1/customers')).status, 401);
  assert.strictEqual((await json('GET', '/api/v1/customers/1')).status, 401);
  assert.strictEqual((await json('GET', '/api/v1/orders')).status, 401);
  assert.strictEqual((await json('GET', '/api/loyalty/Alex')).status, 401);
  assert.strictEqual((await json('GET', '/api/segments')).status, 401);
  assert.strictEqual((await json('GET', '/api/v1/dashboard')).status, 401);
});

test('staff can read customers with the admin token', async () => {
  const r = await json('GET', '/api/v1/customers', undefined, admin);
  assert.strictEqual(r.status, 200);
  assert.ok(Array.isArray(r.body));
});

test('checkout requires the admin token', async () => {
  const r = await json('POST', '/api/v1/checkout', { idScan: ID_CARD, items: ['Gelato'] });
  assert.strictEqual(r.status, 401);
});

// ---------- checkout ----------
test('checkout decrements stock by grams and totals the sale', async () => {
  const before = await stock('OG-002');
  const r = await json('POST', '/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'OG-002', grams: 7 }], paymentMethod: 'cash' }, admin);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.items[0].grams, 7);
  assert.strictEqual(await stock('OG-002'), before - 7);
  assert.strictEqual(r.body.taxRateVerified, false);
});

test('checkout is all-or-nothing when one line has insufficient stock', async () => {
  const beforeBD = await stock('BD-001');
  const r = await json('POST', '/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'BD-001', grams: 1 }, { sku: 'GE-003', grams: 99999 }], paymentMethod: 'cash' }, admin);
  assert.strictEqual(r.status, 409);
  assert.strictEqual(await stock('BD-001'), beforeBD, 'stock must not change when the sale fails');
});

test('checkout rejects unknown products and bad payment methods', async () => {
  assert.strictEqual((await json('POST', '/api/v1/checkout', { idScan: ID_CARD, items: ['Nope'] }, admin)).status, 400);
  assert.strictEqual((await json('POST', '/api/v1/checkout', { idScan: ID_CARD, items: ['Gelato'], paymentMethod: 'bitcoin' }, admin)).status, 400);
  assert.strictEqual((await json('POST', '/api/v1/checkout', { idScan: ID_CARD, items: [] }, admin)).status, 400);
});

// ---------- admin auth on writes ----------
test('write endpoints reject requests without the admin token', async () => {
  assert.strictEqual((await json('POST', '/api/v1/inventory', { strain: 'X' })).status, 401);
  assert.strictEqual((await json('POST', '/api/v1/inventory', { strain: 'X' }, { 'X-Admin-Token': 'wrong' })).status, 401);
  assert.strictEqual((await json('GET', '/api/v1/settings')).status, 401);
});

// ---------- dashboard ----------
test('dashboard numbers are computed from stored sales, and demo data is labelled', async () => {
  const r = await json('GET', '/api/v1/dashboard', undefined, admin);
  assert.strictEqual(r.status, 200);
  assert.ok(r.body.kpis.transactionsToday >= 3, 'seeded demo sales should count for today');
  assert.ok(r.body.kpis.salesToday > 0);
  assert.ok(r.body.kpis.averageBasket > 0);
  assert.ok(r.body.dataNote && r.body.dataNote.toLowerCase().includes('sample'));
  assert.ok(Array.isArray(r.body.attention));
});

test('low stock shows up in the dashboard attention list', async () => {
  await json('POST', '/api/grower/lots', { strain: 'Test Low', quantity: 50, price: 9 }, admin);
  const r = await json('GET', '/api/v1/dashboard', undefined, admin);
  assert.ok(r.body.attention.some(a => a.kind === 'low_stock' && a.text.includes('Test Low')));
});

// ---------- settings ----------
test('settings save encrypts the key, returns only the masked value, and never claims "connected"', async () => {
  const r = await json('PUT', '/api/v1/settings/traceability', { system: 'metrc', apiKey: 'METRC-SANDBOX-ABCD1234' }, admin);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.keyMasked, '****1234');
  assert.strictEqual(r.body.status, 'saved_unverified');
  assert.ok(!JSON.stringify(r.body).includes('METRC-SANDBOX'), 'full key must not be returned');

  const list = await json('GET', '/api/v1/settings', undefined, admin);
  assert.ok(!JSON.stringify(list.body).includes('METRC-SANDBOX'), 'full key must not be listed');
});

test('test connection is honest: key saved but no live adapter yet', async () => {
  const r = await json('POST', '/api/v1/settings/traceability/test', undefined, admin);
  assert.strictEqual(r.body.status, 'adapter_not_implemented');
});

test('saving with an empty apiKey clears the key; a missing key reports missing_key', async () => {
  const r = await json('PUT', '/api/v1/settings/payments', { provider: 'plaid', apiKey: '' }, admin);
  assert.strictEqual(r.body.status, 'missing_key');
  assert.strictEqual(r.body.keyMasked, null);
});

test('settings reject values outside the allowed list', async () => {
  const r = await json('PUT', '/api/v1/settings/payments', { provider: 'venmo' }, admin);
  assert.strictEqual(r.status, 400);
});

test('hardware preferences save without an API key', async () => {
  const r = await json('PUT', '/api/v1/settings/hardware', { scanner: 'usb_bluetooth', printer: 'none' }, admin);
  assert.strictEqual(r.body.status, 'preferences_saved');
});

test('saving a key fails safely when SETTINGS_ENCRYPTION_KEY is missing', async () => {
  const saved = process.env.SETTINGS_ENCRYPTION_KEY;
  delete process.env.SETTINGS_ENCRYPTION_KEY;
  try {
    const r = await json('PUT', '/api/v1/settings/delivery', { provider: 'onfleet', apiKey: 'ONFLEET-XYZ9' }, admin);
    assert.strictEqual(r.status, 503);
  } finally {
    process.env.SETTINGS_ENCRYPTION_KEY = saved;
  }
});

// ---------- placeholders are labelled ----------
test('compliance and marketing responses are labelled as placeholders', async () => {
  const c = await json('POST', '/api/v1/compliance/check', { customerId: 1, items: ['a'] }, admin);
  assert.strictEqual(c.body.placeholder, true);
  const m = await json('GET', '/api/marketing/insights', undefined, admin);
  assert.strictEqual(typeof m.body.reached, 'number');
  assert.ok(m.body.message);
});

// ---------- lab status blocks sales and hides lots from the public list ----------
test('lots that failed lab testing cannot be sold', async () => {
  const r = await json('POST', '/api/v1/checkout', { idScan: ID_CARD, items: ['Lemon Cherry Gelato'], paymentMethod: 'cash' }, admin);
  assert.strictEqual(r.status, 409);
  assert.ok(r.body.error.includes('not cleared for sale'));
});

test('lots still pending lab results cannot be sold', async () => {
  const r = await json('POST', '/api/v1/checkout', { idScan: ID_CARD, items: ['Pineapple Express'], paymentMethod: 'cash' }, admin);
  assert.strictEqual(r.status, 409);
});

test('public lot list hides lots that are not lab-cleared', async () => {
  const none = await json('GET', '/api/grower/lots');
  assert.deepStrictEqual(none.body, []);
  const r = await json('GET', '/api/grower/lots?storeId=1');
  assert.ok(!r.body.some(l => l.strain === 'Lemon Cherry Gelato'));
  assert.ok(!r.body.some(l => l.strain === 'Pineapple Express'));
  // Sample lots are never offered to shoppers.
  assert.ok(!r.body.some(l => l.strain === 'Blue Dream'));
});

// ---------- sample data toggle ----------
test('sample data loads by default with lots, customers and sales', async () => {
  const s = await json('GET', '/api/v1/data/status', undefined, admin);
  assert.strictEqual(s.body.demoLoaded, true);
  assert.ok(s.body.demoCounts.lots >= 8);
  assert.ok(s.body.demoCounts.customers >= 6);
  assert.ok(s.body.demoCounts.orders >= 20);
});

test('removing sample data leaves real records alone, and loading it again restores it', async () => {
  // A real (non-demo) lot added by staff must survive removing the sample data.
  await json('POST', '/api/grower/lots', { strain: 'Real Lot', quantity: 300, price: 10 }, admin);

  const off = await json('PUT', '/api/v1/data/demo', { enabled: false }, admin);
  assert.strictEqual(off.body.demoLoaded, false);
  assert.strictEqual(off.body.demoCounts.lots, 0);
  const lots = (await json('GET', '/api/v1/inventory', undefined, admin)).body;
  assert.ok(lots.some(l => l.strain === 'Real Lot'), 'real lot must remain');
  assert.ok(!lots.some(l => l.demo), 'no sample lots should remain');

  const on = await json('PUT', '/api/v1/data/demo', { enabled: true }, admin);
  assert.strictEqual(on.body.demoLoaded, true);
  assert.ok((await json('GET', '/api/v1/inventory', undefined, admin)).body.some(l => l.strain === 'Blue Dream'));
});

test('sample data toggle rejects a missing or non-boolean value', async () => {
  const r = await json('PUT', '/api/v1/data/demo', { enabled: 'yes' }, admin);
  assert.strictEqual(r.status, 400);
});

test('sample data toggle requires the admin token', async () => {
  const r = await json('PUT', '/api/v1/data/demo', { enabled: false });
  assert.strictEqual(r.status, 401);
});

// ---------- discount engine ----------
const { evaluate, validateRule } = require('../lib/discounts');
const today = '2026-12-19';
const rule = (over) => ({ id: 1, name: 'r', kind: 'percent', value: 10, appliesTo: { type: 'all', values: [] }, priority: 0, active: true, startDate: null, endDate: null, ...over });
const line = { sku: 'X', strain: 'Gelato', price: 20 };

test('discount: higher priority wins, even when a smaller rule would save more', () => {
  const d = evaluate([line], [rule({ id: 1, name: 'big-low-priority', value: 50, priority: 1 }), rule({ id: 2, name: 'small-high-priority', value: 5, priority: 9 })], today)[0];
  assert.strictEqual(d.ruleName, 'small-high-priority');
  assert.strictEqual(d.discount, 1);
  assert.ok(d.notApplied.some(n => n.name === 'big-low-priority' && n.reason.includes('lower priority')));
});

test('discount: at equal priority the larger discount wins', () => {
  const d = evaluate([line], [rule({ id: 1, name: 'ten', value: 10 }), rule({ id: 2, name: 'twenty', value: 20 })], today)[0];
  assert.strictEqual(d.ruleName, 'twenty');
});

test('discount: inactive, out-of-date and non-matching rules are never applied, and the reason is recorded', () => {
  const rules = [
    rule({ id: 1, name: 'off', active: false }),
    rule({ id: 2, name: 'expired', endDate: '2026-01-01' }),
    rule({ id: 3, name: 'other strain', appliesTo: { type: 'strain', values: ['OG Kush'] } }),
  ];
  const d = evaluate([line], rules, today)[0];
  assert.strictEqual(d.ruleName, null);
  assert.strictEqual(d.discount, 0);
  assert.strictEqual(d.rejected.length, 3);
});

test('discount: fixed amounts never exceed the price', () => {
  const d = evaluate([line], [rule({ kind: 'fixed', value: 999 })], today)[0];
  assert.strictEqual(d.discount, 20);
});

test('discount rules are validated', () => {
  assert.ok(validateRule({ name: '', kind: 'percent', value: 10 }, 1).errors.length > 0);
  assert.ok(validateRule({ name: 'x', kind: 'percent', value: 150 }, 1).errors.some(e => e.includes('cannot exceed')));
  assert.ok(validateRule({ name: 'x', kind: 'percent', value: 10, appliesTo: { type: 'sku' } }, 1).errors.length > 0);
  assert.strictEqual(validateRule({ name: 'x', kind: 'percent', value: 10 }, 5).errors.length, 0);
});

test('discount preview explains the decision and changes nothing', async () => {
  const before = await stock('GE-003');
  const r = await json('POST', '/api/v1/discounts/preview', { items: ['Gelato'] }, admin);
  assert.strictEqual(r.status, 200);
  assert.ok(r.body.lines[0].explanation.includes('Gelato weekend deal'));
  assert.strictEqual(await stock('GE-003'), before, 'preview must not change stock');
});

test('checkout applies the winning discount and totals the net amount', async () => {
  const r = await json('POST', '/api/v1/checkout', { idScan: ID_CARD, items: ['Gelato'], paymentMethod: 'cash' }, admin);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.items[0].discountRule, 'Gelato weekend deal');
  assert.strictEqual(r.body.discount, 2.4); // 15% of $16
  assert.strictEqual(r.body.total, round(13.6 * 1.15));
});

test('discounts can be created and switched off by staff', async () => {
  const created = await json('POST', '/api/v1/discounts', { name: 'Test deal', kind: 'fixed', value: 1, appliesTo: { type: 'all' }, priority: 3 }, admin);
  assert.strictEqual(created.status, 200);
  const off = await json('PUT', '/api/v1/discounts/' + created.body.id, { active: false }, admin);
  assert.strictEqual(off.body.active, false);
  const bad = await json('POST', '/api/v1/discounts', { name: '', kind: 'nope' }, admin);
  assert.strictEqual(bad.status, 400);
});

function round(n) { return Math.round(n * 100) / 100; }

// ---------- customers: duplicates and merge ----------
test('duplicate customers are found by phone even when formatted differently', async () => {
  const r = await json('GET', '/api/v1/customers/duplicates', undefined, admin);
  const group = r.body.find(g => g.customers.some(c => c.name === 'Alex') && g.customers.some(c => c.name === 'Alex R.'));
  assert.ok(group, 'Alex and Alex R. should be grouped');
  assert.strictEqual(group.reason, 'Same phone number');
});

test('merge preview changes nothing; confirmed merge combines points and moves orders', async () => {
  const all = (await json('GET', '/api/v1/customers', undefined, admin)).body;
  const keep = all.find(c => c.name === 'Alex');
  const drop = all.find(c => c.name === 'Alex R.');
  const preview = await json('POST', '/api/v1/customers/merge', { keepId: keep.id, removeId: drop.id }, admin);
  assert.strictEqual(preview.body.preview, true);
  assert.strictEqual(preview.body.pointsCombined, keep.loyaltyPoints + drop.loyaltyPoints);
  assert.ok((await json('GET', '/api/v1/customers', undefined, admin)).body.some(c => c.id === drop.id), 'preview must not remove the record');

  const done = await json('POST', '/api/v1/customers/merge', { keepId: keep.id, removeId: drop.id, confirm: true }, admin);
  assert.strictEqual(done.body.preview, false);
  const after = (await json('GET', '/api/v1/customers', undefined, admin)).body;
  assert.ok(!after.some(c => c.id === drop.id), 'merged record is removed');
  assert.strictEqual(after.find(c => c.id === keep.id).loyaltyPoints, keep.loyaltyPoints + drop.loyaltyPoints);
});

test('merge refuses the same customer twice', async () => {
  const r = await json('POST', '/api/v1/customers/merge', { keepId: 1, removeId: 1 }, admin);
  assert.strictEqual(r.status, 400);
});

// ---------- reports ----------
const { csvCell } = require('../lib/reports');
test('CSV export neutralises spreadsheet formulas and quotes commas', () => {
  assert.strictEqual(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.strictEqual(csvCell('a,b'), '"a,b"');
  assert.strictEqual(csvCell(12.5), '12.5');
});

test('sales report returns only whitelisted fields and a CSV download', async () => {
  const j = await json('GET', '/api/v1/reports/sales?fields=total,evil_field,date', undefined, admin);
  assert.deepStrictEqual(j.body.columns.map(c => c.key), ['total', 'date']);
  const csv = await fetch(base + '/api/v1/reports/sales?format=csv&fields=date,total', { headers: admin });
  assert.strictEqual(csv.status, 200);
  assert.ok(csv.headers.get('content-disposition').includes('attachment'));
  assert.ok((await csv.text()).startsWith('Date,Total'));
});

test('reports require the admin token', async () => {
  assert.strictEqual((await json('GET', '/api/v1/reports/sales')).status, 401);
});

// ---------- reorder ----------
test('reorder suggestions cover every lot with a status and sort urgent items first', async () => {
  const r = await json('GET', '/api/v1/reorder', undefined, admin);
  assert.strictEqual(r.status, 200);
  assert.ok(r.body.length >= 8);
  assert.ok(['reorder_now', 'hold', 'no_sales', 'ok'].includes(r.body[0].status));
  assert.ok(r.body.some(x => x.status === 'hold'), 'lots awaiting lab results are held, not reordered');
});

// ---------- public pickup still works ----------
test('walk-up spots need a staff sign-in, so the public cannot issue spot numbers', async () => {
  const anon = await json('POST', '/api/orders', {}, {});
  assert.strictEqual(anon.status, 401);
  const r = await json('POST', '/api/orders', {}, admin);
  assert.strictEqual(r.status, 200);
  assert.ok(r.body.spotNumber > 0);
});

// ---------- receipts ----------
test('receipt for a sale is plain text, staff only, and totals match the sale', async () => {
  const sale = await json('POST', '/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'WC-004', grams: 3.5 }], paymentMethod: 'cash' }, admin);
  assert.strictEqual(sale.status, 200);
  const denied = await fetch(`${base}/api/v1/orders/${sale.body.id}/receipt`);
  assert.strictEqual(denied.status, 401);
  const r = await fetch(`${base}/api/v1/orders/${sale.body.id}/receipt`, { headers: admin });
  assert.strictEqual(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/plain/);
  const text = await r.text();
  assert.match(text, /GREEN SPOT/);
  assert.match(text, new RegExp(`TOTAL.*\\$${sale.body.total.toFixed(2)}`));
  assert.match(text, /placeholder rate/);
  const missing = await fetch(`${base}/api/v1/orders/999999/receipt`, { headers: admin });
  assert.strictEqual(missing.status, 404);
});

test('health reports in-memory storage when no database is configured', async () => {
  const r = await json('GET', '/api/v1/health');
  assert.strictEqual(r.body.storage, 'memory');
});

// ---------- customer accounts and online pickup ----------
const account = (suffix) => ({
  name: 'Test Customer', email: `shopper-${suffix}-${Date.now()}@example.com`, phone: '555-0100',
  password: 'correct horse battery', ageConfirmed: true,
});
const bearer = token => ({ Authorization: 'Bearer ' + token });
// Answers and confirms setup questions for a store, the way the owner and CS would.
const confirmSetup = async (storeId, answers) => {
  for (const [id, value] of Object.entries(answers)) {
    const put = await json('PUT', `/api/v1/store-setup/${storeId}/${id}`, { value, source: 'State page, checked in test' }, admin);
    if (put.status !== 200) throw new Error(`answer ${id}: ${put.status} ${JSON.stringify(put.body)}`);
    const ok = await json('PUT', `/api/v1/cs/setup/${storeId}/${id}/confirm`, { confirmed: true }, admin);
    if (ok.status !== 200) throw new Error(`confirm ${id}: ${ok.status}`);
  }
};
const DELIVERY_SETUP = { delivery_rules: 'Brooklyn, 9am to 9pm, driver checks ID', delivery_procedure: true };
const MEDICAL_SETUP = { medical_tax_rate: 3.15, medical_registry_check: 'State verification tool and the certification', medical_min_age: 21, medical_delivery: false };
const qtyOf = async sku => (await json('GET', '/api/v1/inventory', undefined, admin)).body.find(i => i.sku === sku).quantity;

test('online accounts stay closed until the store sets its state', async () => {
  const closed = await json('POST', '/api/account/register', account('closed'));
  assert.strictEqual(closed.status, 409);
  const bad = await json('PUT', '/api/v1/store', { state: 'ZZ' }, admin);
  assert.strictEqual(bad.status, 400);
  const set = await json('PUT', '/api/v1/store', { name: 'Test Store', state: 'ny' }, admin);
  assert.strictEqual(set.status, 200);
  assert.strictEqual(set.body.rules.state, 'NY');
  assert.strictEqual(set.body.rules.verified, false, 'rules stay unverified until a professional confirms them');
  assert.strictEqual((await json('GET', '/api/v1/store')).status, 401);
  assert.strictEqual((await json('GET', '/api/v1/store', undefined, admin)).body.profile.state, 'NY');
});

test('creating an account needs an age confirmation and a valid password', async () => {
  const noAge = await json('POST', '/api/account/register', { ...account('a'), ageConfirmed: false });
  assert.strictEqual(noAge.status, 400);
  const short = await json('POST', '/api/account/register', { ...account('b'), password: 'short' });
  assert.strictEqual(short.status, 400);
  const bad = await json('POST', '/api/account/register', { ...account('c'), email: 'not-an-email' });
  assert.strictEqual(bad.status, 400);
});

test('sign in works, and a wrong password gives the same reply as an unknown email', async () => {
  const a = account('login');
  const made = await json('POST', '/api/account/register', a);
  assert.strictEqual(made.status, 201);
  assert.ok(made.body.token);
  const ok = await json('POST', '/api/account/login', { email: a.email, password: a.password });
  assert.strictEqual(ok.status, 200);
  const wrong = await json('POST', '/api/account/login', { email: a.email, password: 'wrong password' });
  const unknown = await json('POST', '/api/account/login', { email: 'nobody@example.com', password: 'wrong password' });
  assert.strictEqual(wrong.status, 401);
  assert.deepStrictEqual(wrong.body, unknown.body);
  const dup = await json('POST', '/api/account/register', a);
  assert.strictEqual(dup.status, 409);
});

test('account pages need a signed-in customer', async () => {
  assert.strictEqual((await json('GET', '/api/account/orders')).status, 401);
  assert.strictEqual((await json('POST', '/api/account/orders', { items: ['OG-002'] })).status, 401);
  assert.strictEqual((await json('GET', '/api/account/orders', undefined, bearer('not-a-real-token'))).status, 401);
});

test('an online order holds stock, and cancelling gives it back', async () => {
  const made = await json('POST', '/api/account/register', account('hold'));
  const before = await qtyOf('OG-002');
  const placed = await json('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 2 }] }, bearer(made.body.token));
  assert.strictEqual(placed.status, 201);
  assert.ok(placed.body.spotNumber > 0);
  assert.strictEqual(placed.body.items.length, 2);
  assert.strictEqual(await qtyOf('OG-002'), round(before - 7));

  const cancelled = await json('POST', `/api/account/orders/${placed.body.id}/cancel`, undefined, bearer(made.body.token));
  assert.strictEqual(cancelled.status, 200);
  assert.strictEqual(cancelled.body.status, 'cancelled');
  assert.strictEqual(await qtyOf('OG-002'), before);
  const again = await json('POST', `/api/account/orders/${placed.body.id}/cancel`, undefined, bearer(made.body.token));
  assert.strictEqual(again.status, 409);
});

test('a customer sees only their own orders and cannot cancel someone else\'s', async () => {
  const one = await json('POST', '/api/account/register', account('one'));
  const two = await json('POST', '/api/account/register', account('two'));
  const placed = await json('POST', '/api/account/orders', { items: ['WC-004'] }, bearer(one.body.token));
  const mine = await json('GET', '/api/account/orders', undefined, bearer(two.body.token));
  assert.ok(!mine.body.some(o => o.id === placed.body.id), 'second customer must not see the first order');
  const steal = await json('POST', `/api/account/orders/${placed.body.id}/cancel`, undefined, bearer(two.body.token));
  assert.strictEqual(steal.status, 404);
});

test('report breakdowns by strain, day and payment add up to the same revenue', async () => {
  const byStrain = await json('GET', '/api/v1/reports/sales?groupBy=strain', undefined, admin);
  const byDay = await json('GET', '/api/v1/reports/sales?groupBy=day', undefined, admin);
  const byPay = await json('GET', '/api/v1/reports/sales?groupBy=payment', undefined, admin);
  assert.strictEqual(byStrain.status, 200);
  assert.ok(byStrain.body.rows.length > 0);
  assert.strictEqual(byStrain.body.total, byDay.body.total);
  assert.strictEqual(byDay.body.total, byPay.body.total);
  const bad = await json('GET', '/api/v1/reports/sales?groupBy=nonsense', undefined, admin);
  assert.strictEqual(bad.status, 400);
});

test('online orders are refused for lab-blocked lots, unknown items and over the limit', async () => {
  const made = await json('POST', '/api/account/register', account('limits'));
  const t = bearer(made.body.token);
  const failed = await json('POST', '/api/account/orders', { items: ['Lemon Cherry Gelato'] }, t);
  assert.strictEqual(failed.status, 409);
  const unknown = await json('POST', '/api/account/orders', { items: ['Nonexistent'] }, t);
  assert.strictEqual(unknown.status, 400);
  const tooMuch = await json('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 9 }] }, t);
  assert.strictEqual(tooMuch.status, 400, 'more than 28 g in one order is refused');
});

// A licence as a scanner would send it: the holder is 36, and it does not expire until 2099.
const ID_CARD = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSMITH\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
const YOUNG_ID = ID_CARD.replace('DBB04011990', 'DBB' + '12202010');

test('staff completes an online pickup: discounts and tax applied, counted as a sale', async () => {
  const made = await json('POST', '/api/account/register', account('pickup'));
  const placed = await json('POST', '/api/account/orders', { items: ['OG-002'] }, bearer(made.body.token));
  const noId = await json('POST', `/api/v1/orders/${placed.body.id}/fulfil`, { paymentMethod: 'cash' }, admin);
  assert.strictEqual(noId.status, 400, 'the ID must be scanned before handover');
  const young = await json('POST', `/api/v1/orders/${placed.body.id}/fulfil`, { paymentMethod: 'cash', idScan: YOUNG_ID }, admin);
  assert.strictEqual(young.status, 400, 'an underage ID is refused');
  const done = await json('POST', `/api/v1/orders/${placed.body.id}/fulfil`, { paymentMethod: 'cash', idScan: ID_CARD }, admin);
  assert.strictEqual(done.body.idCheck.age, 36);
  assert.ok(!JSON.stringify(done.body).includes('SMITH'), 'the name is not kept');
  assert.strictEqual(done.status, 200);
  assert.strictEqual(done.body.status, 'completed');
  assert.strictEqual(done.body.total, round(done.body.subtotal - done.body.discount + done.body.tax));
  const again = await json('POST', `/api/v1/orders/${placed.body.id}/fulfil`, { paymentMethod: 'cash', idScan: ID_CARD }, admin);
  assert.strictEqual(again.status, 409);
  const denied = await json('POST', `/api/v1/orders/${placed.body.id}/fulfil`, {});
  assert.strictEqual(denied.status, 401);
});

function round(n) { return Math.round(n * 100) / 100; }

// ---------- setup, staff logins, roles and stores ----------
test('setup creates the company, first store and owner login, and only runs once', async () => {
  const status = await json('GET', '/api/v1/setup/status');
  assert.strictEqual(typeof status.body.setUp, 'boolean');
  if (status.body.setUp) {
    const again = await json('POST', '/api/v1/setup', { setupCode: 'test-admin-token' });
    assert.strictEqual(again.status, 409);
    return;
  }
  const wrongCode = await json('POST', '/api/v1/setup', { setupCode: 'guess', companyName: 'Acme Cannabis', storeName: 'Downtown', state: 'NY', ownerName: 'Owner Person', email: 'owner@acme.example', password: 'owner-password-1' });
  assert.strictEqual(wrongCode.status, 403);
  const done = await json('POST', '/api/v1/setup', { setupCode: 'test-admin-token', companyName: 'Acme Cannabis', storeName: 'Downtown', state: 'NY', ownerName: 'Owner Person', email: 'owner@acme.example', password: 'owner-password-1' });
  assert.strictEqual(done.status, 201);
  assert.strictEqual(done.body.staff.role, 'owner');
  const again = await json('POST', '/api/v1/setup', { setupCode: 'test-admin-token', companyName: 'Other Co', storeName: 'X', state: 'NJ', ownerName: 'Someone', email: 'x@example.com', password: 'another-password' });
  assert.strictEqual(again.status, 409);
});

test('staff sign in with email and password, and the session shows their role', async () => {
  const bad = await json('POST', '/api/v1/session/login', { email: 'owner@acme.example', password: 'wrong-password' });
  assert.strictEqual(bad.status, 401);
  const ok = await json('POST', '/api/v1/session/login', { email: 'owner@acme.example', password: 'owner-password-1' });
  assert.strictEqual(ok.status, 200);
  const me = await json('GET', '/api/v1/session', undefined, bearer(ok.body.token));
  assert.strictEqual(me.body.staff.role, 'owner');
  assert.strictEqual(me.body.company.name, 'Acme Cannabis');
});

let cashierToken;
test('a cashier can sell but cannot change stock, reports or settings', async () => {
  const made = await json('POST', '/api/v1/staff', { name: 'Casey Cashier', email: 'casey@acme.example', password: 'casey-password-1', role: 'cashier' }, admin);
  assert.strictEqual(made.status, 201);
  const signIn = await json('POST', '/api/v1/session/login', { email: 'casey@acme.example', password: 'casey-password-1' });
  cashierToken = signIn.body.token;
  const t = bearer(cashierToken);
  const sale = await json('POST', '/api/v1/checkout', { idScan: ID_CARD, storeId: 1, items: [{ sku: 'OG-002', grams: 3.5 }], paymentMethod: 'cash' }, t);
  assert.strictEqual(sale.status, 200);
  assert.strictEqual((await json('POST', '/api/v1/inventory', { sku: 'X-1', strain: 'Nope', quantity: 10, price: 1, storeId: 1 }, t)).status, 403);
  assert.strictEqual((await json('GET', '/api/v1/reports/sales', undefined, t)).status, 403);
  assert.strictEqual((await json('PUT', '/api/v1/settings/delivery', { provider: 'x' }, t)).status, 403);
  assert.strictEqual((await json('GET', '/api/v1/staff', undefined, t)).status, 403);
});

test('a manager can run reports and change stock, but not staff or settings', async () => {
  const made = await json('POST', '/api/v1/staff', { name: 'Morgan Manager', email: 'morgan@acme.example', password: 'morgan-password-1', role: 'manager' }, admin);
  assert.strictEqual(made.status, 201);
  const t = bearer((await json('POST', '/api/v1/session/login', { email: 'morgan@acme.example', password: 'morgan-password-1' })).body.token);
  assert.strictEqual((await json('GET', '/api/v1/reports/sales', undefined, t)).status, 200);
  assert.strictEqual((await json('POST', '/api/v1/inventory', { sku: 'MG-1', strain: 'Manager Lot', quantity: 50, price: 9, labResult: 'Pass', storeId: 1 }, t)).status, 200);
  assert.strictEqual((await json('GET', '/api/v1/staff', undefined, t)).status, 403);
});

test('a disabled staff login stops working at once', async () => {
  const list = await json('GET', '/api/v1/staff', undefined, admin);
  const casey = list.body.find(m => m.email === 'casey@acme.example');
  const off = await json('PUT', `/api/v1/staff/${casey.id}`, { disabled: true }, admin);
  assert.strictEqual(off.status, 200);
  assert.strictEqual((await json('GET', '/api/v1/customers', undefined, bearer(cashierToken))).status, 401);
  assert.strictEqual((await json('POST', '/api/v1/session/login', { email: 'casey@acme.example', password: 'casey-password-1' })).status, 401);
});

test('the company keeps at least one active owner', async () => {
  const list = await json('GET', '/api/v1/staff', undefined, admin);
  const owner = list.body.find(m => m.email === 'owner@acme.example');
  const demote = await json('PUT', `/api/v1/staff/${owner.id}`, { role: 'manager' }, admin);
  assert.strictEqual(demote.status, 409);
});

test('stock and sales in one store never show up in another store', async () => {
  const second = await json('POST', '/api/v1/stores', { name: 'Uptown', state: 'NJ' }, admin);
  assert.strictEqual(second.status, 201);
  const sid = second.body.id;
  const lot = await json('POST', '/api/v1/inventory', { sku: 'UP-1', strain: 'Uptown Lot', quantity: 100, price: 11, labResult: 'Pass', storeId: sid }, admin);
  assert.strictEqual(lot.status, 200);
  const before1 = await qtyOf('OG-002');
  const noStore = await json('POST', '/api/v1/checkout', { idScan: ID_CARD, items: ['UP-1'], paymentMethod: 'cash' }, admin);
  assert.strictEqual(noStore.status, 400, 'with two stores, a sale must say which store');
  const sale = await json('POST', '/api/v1/checkout', { idScan: ID_CARD, storeId: sid, items: [{ sku: 'UP-1', grams: 3.5 }], paymentMethod: 'cash' }, admin);
  assert.strictEqual(sale.status, 200);
  assert.strictEqual(sale.body.storeId, sid);
  assert.strictEqual(await qtyOf('OG-002'), before1, 'store 1 stock is unchanged by a store 2 sale');
  const wrongStore = await json('POST', '/api/v1/checkout', { idScan: ID_CARD, storeId: 1, items: [{ sku: 'UP-1', grams: 3.5 }], paymentMethod: 'cash' }, admin);
  assert.strictEqual(wrongStore.status, 400, 'a lot from another store cannot be sold here');
});

test('reports can be broken down by store, and each store keeps its own state rules', async () => {
  const byStore = await json('GET', '/api/v1/reports/sales?groupBy=store', undefined, admin);
  assert.strictEqual(byStore.status, 200);
  assert.ok(byStore.body.rows.some(r => r.group === 'Uptown'));
  const one = await json('GET', '/api/v1/reports/sales?storeId=1', undefined, admin);
  assert.ok(one.body.rows.every(r => r.items !== undefined));
  const stores = await json('GET', '/api/v1/stores', undefined, admin);
  const states = stores.body.map(s => s.state).sort();
  assert.deepStrictEqual(states, ['NJ', 'NY']);
});

// ---------- store-restricted staff, sign-in protection, support switch ----------
test('a staff login limited to one store cannot sell in, or see figures for, another store', async () => {
  const stores = (await json('GET', '/api/v1/stores', undefined, admin)).body;
  const uptown = stores.find(s => s.name === 'Uptown');
  const downtown = stores.find(s => s.name !== 'Uptown');
  const made = await json('POST', '/api/v1/staff', { name: 'Uptown Only', email: 'uptown@acme.example', password: 'uptown-password-1', role: 'cashier', storeIds: [uptown.id] }, admin);
  assert.strictEqual(made.status, 201);
  const t = bearer((await json('POST', '/api/v1/session/login', { email: 'uptown@acme.example', password: 'uptown-password-1' })).body.token);
  const wrong = await json('POST', '/api/v1/checkout', { idScan: ID_CARD, storeId: downtown.id, items: [{ sku: 'OG-002', grams: 3.5 }], paymentMethod: 'cash' }, t);
  assert.strictEqual(wrong.status, 403, 'a login cannot sell in a store it is not allowed to use');
  const right = await json('POST', '/api/v1/checkout', { idScan: ID_CARD, storeId: uptown.id, items: [{ sku: 'UP-1', grams: 3.5 }], paymentMethod: 'cash' }, t);
  assert.strictEqual(right.status, 200);
  const dash = await json('GET', '/api/v1/dashboard', undefined, t);
  assert.strictEqual(dash.status, 200);
  assert.deepStrictEqual(dash.body.stores.map(x => x.id), [uptown.id], 'a one-store login sees only its own store on the dashboard');
  const voidTry = await json('POST', '/api/v1/orders/' + right.body.id + '/void', { reason: 'test' }, t);
  assert.strictEqual(voidTry.status, 403, 'a cashier cannot void a sale');
  const sales = await json('GET', '/api/v1/reports/sales', undefined, bearer((await json('POST', '/api/v1/session/login', { email: 'morgan@acme.example', password: 'morgan-password-1' })).body.token));
  assert.ok(sales.body.rows.length >= 0);
  const denied = await json('GET', '/api/v1/reports/sales', undefined, t);
  assert.strictEqual(denied.status, 403, 'a cashier cannot run reports at all');
});

test('a manager limited to one store only sees that store in reports', async () => {
  const stores = (await json('GET', '/api/v1/stores', undefined, admin)).body;
  const uptown = stores.find(s => s.name === 'Uptown');
  await json('POST', '/api/v1/staff', { name: 'Uptown Manager', email: 'umanager@acme.example', password: 'umanager-password-1', role: 'manager', storeIds: [uptown.id] }, admin);
  const t = bearer((await json('POST', '/api/v1/session/login', { email: 'umanager@acme.example', password: 'umanager-password-1' })).body.token);
  const report = await json('GET', '/api/v1/reports/sales?groupBy=store', undefined, t);
  assert.strictEqual(report.status, 200);
  assert.ok(report.body.rows.every(r => r.group === 'Uptown'), 'only the manager\'s own store appears');
});

test('repeated wrong passwords lock a sign-in for a while, even for the right password', async () => {
  const email = 'locked@acme.example';
  await json('POST', '/api/v1/staff', { name: 'Locked Out', email, password: 'locked-password-1', role: 'cashier' }, admin);
  for (let i = 0; i < 5; i++) {
    assert.strictEqual((await json('POST', '/api/v1/session/login', { email, password: 'wrong-guess' })).status, 401);
  }
  const blocked = await json('POST', '/api/v1/session/login', { email, password: 'locked-password-1' });
  assert.strictEqual(blocked.status, 429);
});

test('the support override can be switched off', async () => {
  process.env.SUPPORT_ACCESS = 'off';
  try {
    assert.strictEqual((await json('GET', '/api/v1/settings', undefined, admin)).status, 401);
  } finally {
    delete process.env.SUPPORT_ACCESS;
  }
  assert.strictEqual((await json('GET', '/api/v1/settings', undefined, admin)).status, 200);
});

test('changing a staff password ends their existing sessions', async () => {
  await json('POST', '/api/v1/staff', { name: 'Reset Me', email: 'reset@acme.example', password: 'reset-password-1', role: 'cashier' }, admin);
  const first = await json('POST', '/api/v1/session/login', { email: 'reset@acme.example', password: 'reset-password-1' });
  assert.strictEqual((await json('GET', '/api/v1/session', undefined, bearer(first.body.token))).status, 200);
  const list = (await json('GET', '/api/v1/staff', undefined, admin)).body;
  const id = list.find(m => m.email === 'reset@acme.example').id;
  assert.strictEqual((await json('PUT', `/api/v1/staff/${id}`, { password: 'reset-password-2' }, admin)).status, 200);
  assert.strictEqual((await json('GET', '/api/v1/session', undefined, bearer(first.body.token))).status, 401);
  assert.strictEqual((await json('POST', '/api/v1/session/login', { email: 'reset@acme.example', password: 'reset-password-2' })).status, 200);
});

// ---------- roles, district managers, email reset ----------
const { setTransport } = require('../lib/mailer');

test('owners can build a custom role from permissions and give it to staff', async () => {
  const made = await json('POST', '/api/v1/roles', { name: 'Floor Lead', permissions: ['sell', 'pickup', 'reports_view'] }, admin);
  assert.strictEqual(made.status, 201);
  const roleId = made.body.id;
  const badPerm = await json('POST', '/api/v1/roles', { name: 'Bad', permissions: ['launch_rockets'] }, admin);
  assert.strictEqual(badPerm.status, 400);
  const login = await json('POST', '/api/v1/staff', { name: 'Flo Lead', email: 'flo@acme.example', password: 'flo-password-1', roleId }, admin);
  assert.strictEqual(login.status, 201);
  assert.strictEqual(login.body.role, roleId);
  const t = bearer((await json('POST', '/api/v1/session/login', { email: 'flo@acme.example', password: 'flo-password-1' })).body.token);
  assert.strictEqual((await json('GET', '/api/v1/reports/sales', undefined, t)).status, 200);
  assert.strictEqual((await json('PUT', '/api/v1/settings/delivery', { provider: 'x' }, t)).status, 403);
  const changed = await json('PUT', `/api/v1/roles/${roleId}`, { permissions: ['sell'] }, admin);
  assert.strictEqual(changed.status, 200);
  assert.strictEqual((await json('GET', '/api/v1/reports/sales', undefined, t)).status, 403, 'a role change takes effect straight away');
});

test('the Owner role cannot be changed, and only owners can give it out', async () => {
  assert.strictEqual((await json('PUT', '/api/v1/roles/owner', { permissions: ['sell'] }, admin)).status, 409);
  assert.strictEqual((await json('DELETE', '/api/v1/roles/owner', undefined, admin)).status, 409);
  const made = await json('POST', '/api/v1/roles', { name: 'HR Lead', permissions: ['staff_manage'] }, admin);
  await json('POST', '/api/v1/staff', { name: 'Hr Person', email: 'hr@acme.example', password: 'hr-password-1', roleId: made.body.id }, admin);
  const t = bearer((await json('POST', '/api/v1/session/login', { email: 'hr@acme.example', password: 'hr-password-1' })).body.token);
  const promote = await json('POST', '/api/v1/staff', { name: 'Sneaky Owner', email: 'sneaky@acme.example', password: 'sneaky-password-1', roleId: 'owner' }, t);
  assert.strictEqual(promote.status, 403);
});

test('a district manager can work across the stores they are given, and nothing else', async () => {
  const stores = (await json('GET', '/api/v1/stores', undefined, admin)).body;
  const ids = stores.map(s => s.id);
  const made = await json('POST', '/api/v1/staff', { name: 'Dee District', email: 'dee@acme.example', password: 'dee-password-1', roleId: 'district_manager', storeIds: ids }, admin);
  assert.strictEqual(made.status, 201);
  const t = bearer((await json('POST', '/api/v1/session/login', { email: 'dee@acme.example', password: 'dee-password-1' })).body.token);
  const report = await json('GET', '/api/v1/reports/sales?groupBy=store', undefined, t);
  assert.strictEqual(report.status, 200);
  assert.ok(new Set(report.body.rows.map(r => r.group)).size >= 2, 'a district manager sees more than one store');
  assert.strictEqual((await json('GET', '/api/v1/staff', undefined, t)).status, 403);
});

test('a password reset link is emailed, works once, and ends old sessions', async () => {
  await json('POST', '/api/v1/staff', { name: 'Forget Me', email: 'forget@acme.example', password: 'forget-password-1', roleId: 'cashier' }, admin);
  const old = await json('POST', '/api/v1/session/login', { email: 'forget@acme.example', password: 'forget-password-1' });
  const sent = [];
  setTransport(async m => { sent.push(m); return { sent: true }; });
  try {
    const reply = await json('POST', '/api/v1/session/forgot', { email: 'forget@acme.example' });
    assert.strictEqual(reply.status, 200);
    assert.strictEqual(sent.length, 1);
    const token = sent[0].text.match(/reset\.html\?token=([\w-]+)/)[1];
    const unknown = await json('POST', '/api/v1/session/forgot', { email: 'nobody-here@example.com' });
    assert.deepStrictEqual(unknown.body, reply.body, 'same reply for unknown emails');
    assert.strictEqual(sent.length, 1, 'no email for unknown addresses');
    const done = await json('POST', '/api/v1/session/reset', { token, password: 'forget-password-2' });
    assert.strictEqual(done.status, 200);
    assert.strictEqual((await json('GET', '/api/v1/session', undefined, bearer(old.body.token))).status, 401);
    assert.strictEqual((await json('POST', '/api/v1/session/reset', { token, password: 'forget-password-3' })).status, 400, 'a link works once');
    assert.strictEqual((await json('POST', '/api/v1/session/login', { email: 'forget@acme.example', password: 'forget-password-2' })).status, 200);
  } finally {
    setTransport(null);
  }
});

test('customers can reset a password by email too', async () => {
  const email = `reset-cust-${Date.now()}@example.com`;
  await json('POST', '/api/account/register', { name: 'Reset Customer', email, password: 'old-customer-pass', ageConfirmed: true });
  const sent = [];
  setTransport(async m => { sent.push(m); return { sent: true }; });
  try {
    await json('POST', '/api/account/forgot', { email });
    const token = sent[0].text.match(/reset\.html\?token=([\w-]+)/)[1];
    assert.strictEqual((await json('POST', '/api/account/reset', { token, password: 'new-customer-pass' })).status, 200);
    assert.strictEqual((await json('POST', '/api/account/login', { email, password: 'new-customer-pass' })).status, 200);
  } finally {
    setTransport(null);
  }
});

// ---------- reset emails are rate limited ----------
test('reset emails are limited per address, and the reply stays the same', async () => {
  await json('POST', '/api/v1/staff', { name: 'Limit Me', email: 'limit@acme.example', password: 'limit-password-1', roleId: 'cashier' }, admin);
  const sent = [];
  setTransport(async m => { sent.push(m); return { sent: true }; });
  try {
    const replies = [];
    for (let i = 0; i < 5; i++) replies.push(await json('POST', '/api/v1/session/forgot', { email: 'limit@acme.example' }));
    assert.strictEqual(sent.length, 3, 'three reset emails an hour, then no more');
    assert.ok(replies.every(r => r.status === 200 && r.body.ok));
    assert.deepStrictEqual(replies[4].body, replies[0].body, 'the reply does not reveal the limit');
  } finally {
    setTransport(null);
  }
});

// ---------- roles can limit stores ----------
test('a role can limit its logins to certain stores', async () => {
  const second = (await json('POST', '/api/v1/stores', { name: 'Riverside', state: 'NY' }, admin)).body;
  const role = await json('POST', '/api/v1/roles', { name: 'Riverside lead', permissions: ['sell', 'reports_view'], storeIds: [second.id] }, admin);
  assert.strictEqual(role.status, 201);
  const made = await json('POST', '/api/v1/staff', { name: 'River Lead', email: 'river@acme.example', password: 'river-password-1', roleId: role.body.id }, admin);
  assert.strictEqual(made.status, 201);
  const login = await json('POST', '/api/v1/session/login', { email: 'river@acme.example', password: 'river-password-1' });
  const seen = await json('GET', '/api/v1/session', undefined, bearer(login.body.token));
  assert.deepStrictEqual(seen.body.stores.map(s => s.id), [second.id], 'only the role\'s store is visible');
  assert.strictEqual((await json('POST', '/api/v1/roles', { name: 'Ghost stores', permissions: ['sell'], storeIds: [999] }, admin)).status, 400);
});

// ---------- support access ----------
test('support gets in only with a one-time code from the owner, and everything they do is recorded', async () => {
  const owner = await json('POST', '/api/v1/session/login', { email: 'owner@acme.example', password: 'owner-password-1' });
  const me = bearer(owner.body.token);
  assert.strictEqual((await json('POST', '/api/v1/support-grants', { hours: 0 }, me)).status, 400, 'at least one hour');
  const made = await json('POST', '/api/v1/support-grants', { hours: 1 }, me);
  assert.strictEqual(made.status, 201);
  assert.match(made.body.code, /^[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/);
  const code = made.body.code;

  assert.strictEqual((await json('POST', '/api/v1/support/redeem', { code: '0000-0000-0000' })).status, 401, 'wrong code');
  const started = await json('POST', '/api/v1/support/redeem', { code: code.replace(/-/g, '').toUpperCase() });
  assert.strictEqual(started.status, 200, 'the code works with or without dashes');
  const supportToken = bearer(started.body.token);

  const seen = await json('GET', '/api/v1/session', undefined, supportToken);
  assert.strictEqual(seen.body.staff.support, true);
  assert.strictEqual((await json('GET', '/api/v1/customers', undefined, supportToken)).status, 200);
  assert.strictEqual((await json('POST', '/api/v1/support-grants', { hours: 1 }, supportToken)).status, 403, 'support cannot grant itself more access');
  assert.strictEqual((await json('POST', '/api/v1/support/redeem', { code })).status, 401, 'a code works once');

  const log = await json('GET', '/api/v1/support-grants', undefined, me);
  assert.ok(log.body.activity.some(a => a.path === '/api/v1/customers' && a.status === 200), 'support activity is recorded');
  const grant = log.body.grants.find(g => g.id === made.body.id);
  assert.strictEqual(grant.redeemedAt !== null, true);

  assert.strictEqual((await json('DELETE', `/api/v1/support-grants/${made.body.id}`, undefined, me)).status, 200);
  assert.strictEqual((await json('GET', '/api/v1/session', undefined, supportToken)).status, 401, 'turning it off ends support at once');
});

test('the owner can switch support off completely', async () => {
  const owner = await json('POST', '/api/v1/session/login', { email: 'owner@acme.example', password: 'owner-password-1' });
  const made = await json('POST', '/api/v1/support-grants', { hours: 1 }, bearer(owner.body.token));
  process.env.SUPPORT_ACCESS = 'off';
  try {
    assert.strictEqual((await json('POST', '/api/v1/support/redeem', { code: made.body.code })).status, 403);
    assert.strictEqual((await json('GET', '/api/v1/support-grants', undefined, bearer(owner.body.token))).body.switchedOff, true);
  } finally {
    delete process.env.SUPPORT_ACCESS;
  }
});

// ---------- backups ----------
test('an owner can take a backup, and only owners can', async () => {
  const { checkBackup } = require('../lib/backup');
  await json('POST', '/api/v1/staff', { name: 'Backup Cashier', email: 'cashier-backup@acme.example', password: 'cashier-pass-1', roleId: 'cashier' }, admin);
  const cashier = await json('POST', '/api/v1/session/login', { email: 'cashier-backup@acme.example', password: 'cashier-pass-1' });
  assert.strictEqual((await json('GET', '/api/v1/backup', undefined, bearer(cashier.body.token))).status, 403);
  const owner = await json('POST', '/api/v1/session/login', { email: 'owner@acme.example', password: 'owner-password-1' });
  const backup = await json('GET', '/api/v1/backup', undefined, bearer(owner.body.token));
  assert.strictEqual(backup.status, 200);
  const check = checkBackup(backup.body);
  assert.strictEqual(check.ok, true);
  assert.ok(check.counts.staff >= 3 && check.counts.stores >= 2);
  assert.strictEqual(checkBackup({ inventory: [] }).ok, false, 'an incomplete file is refused');
  assert.strictEqual(checkBackup(null).ok, false);
});

// ---------- owner summary ----------
test('the owner summary compares the range with the one before, and can be emailed as plain text', async () => {
  const owner = await json('POST', '/api/v1/session/login', { email: 'owner@acme.example', password: 'owner-password-1' });
  const me = bearer(owner.body.token);
  const today = new Date().toISOString().slice(0, 10);
  const s = await json('GET', `/api/v1/reports/summary?from=${today}&to=${today}`, undefined, me);
  assert.strictEqual(s.status, 200);
  assert.ok(Array.isArray(s.body.daily) && s.body.daily.length === 1);
  assert.ok(s.body.busyTimes.cells.length === 168);
  assert.strictEqual((await json('GET', '/api/v1/reports/summary?from=2026-12-19&to=2026-12-01', undefined, me)).status, 400);
  assert.strictEqual((await json('GET', `/api/v1/reports/summary?from=${today}&to=${today}&tz=Not/AZone`, undefined, me)).status, 400);
  const cashier = await json('POST', '/api/v1/session/login', { email: 'cashier-backup@acme.example', password: 'cashier-pass-1' });
  assert.strictEqual((await json('GET', '/api/v1/reports/summary', undefined, bearer(cashier.body.token))).status, 403);

  const sent = [];
  setTransport(async m => { sent.push(m); return { sent: true }; });
  try {
    const bad = await json('POST', `/api/v1/reports/summary/email?from=${today}&to=${today}`, { email: 'not-an-email' }, me);
    assert.strictEqual(bad.status, 400);
    const ok = await json('POST', `/api/v1/reports/summary/email?from=${today}&to=${today}`, { email: 'Owner@Acme.example' }, me);
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(sent[0].to, 'owner@acme.example');
    assert.match(sent[0].text, /Revenue before tax/);
    assert.ok(!/<[a-z]/i.test(sent[0].text), 'plain text only');
  } finally {
    setTransport(null);
  }
});

// ---------- ID scan at the register ----------
test('a register sale with an underage ID is refused before any stock is taken', async () => {
  const before = await qtyOf('OG-002');
  const refused = await json('POST', '/api/v1/checkout', { items: ['OG-002'], paymentMethod: 'cash', idScan: YOUNG_ID, storeId: 1 }, admin);
  assert.strictEqual(refused.status, 400);
  assert.strictEqual(await qtyOf('OG-002'), before, 'no stock was taken');
  const ok = await json('POST', '/api/v1/checkout', { items: ['OG-002'], paymentMethod: 'cash', idScan: ID_CARD, storeId: 1 }, admin);
  assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
  assert.strictEqual(ok.body.idCheck.age, 36);
});

// ---------- store features are off until Green Spot turns them on ----------
test('delivery and state tracking stay off until Green Spot turns them on for a store', async () => {
  const owner = await json('POST', '/api/v1/session/login', { email: 'owner@acme.example', password: 'owner-password-1' });
  const ownerTry = await json('PUT', '/api/v1/stores/1/features', { delivery: true }, bearer(owner.body.token));
  assert.strictEqual(ownerTry.status, 401, 'an owner cannot switch features on');
  const st = (await json('GET', '/api/v1/stores', undefined, admin)).body.find(x => x.id === 1);
  assert.deepStrictEqual(st.features, { delivery: false, stateTracking: false, medical: false, phoneAi: false });
  const bad = await json('PUT', '/api/v1/stores/1/features', { delivery: 'yes' }, admin);
  assert.strictEqual(bad.status, 400);
  await confirmSetup(1, DELIVERY_SETUP);
  const on = await json('PUT', '/api/v1/stores/1/features', { delivery: true }, admin);
  assert.strictEqual(on.status, 200);
  assert.strictEqual(on.body.features.delivery, true);
  assert.strictEqual(on.body.features.stateTracking, false, 'other features keep their setting');
});

// ---------- delivery ----------
test('a delivery needs a full address, and is only handed over at the door after dispatch', async () => {
  await json('PUT', '/api/v1/stores/1/features', { delivery: false }, admin);
  const made = await json('POST', '/api/account/register', account('delivery'));
  const t = bearer(made.body.token);
  const off = await json('POST', '/api/account/orders', { items: ['OG-002'], fulfilment: 'delivery', address: { line1: '14 Main Street', city: 'Albany', zip: '12207', state: 'NY' }, storeId: 1 }, t);
  assert.strictEqual(off.status, 409, 'delivery is refused while it is turned off');
  await confirmSetup(1, DELIVERY_SETUP);
  await json('PUT', '/api/v1/stores/1/features', { delivery: true }, admin);
  const noAddress = await json('POST', '/api/account/orders', { items: ['OG-002'], fulfilment: 'delivery', address: { line1: '12', state: 'NY' }, storeId: 1, deliveryConsent: true }, t);
  assert.strictEqual(noAddress.status, 400);
  const noConsent = await json('POST', '/api/account/orders', { items: ['OG-002'], fulfilment: 'delivery', address: { line1: '14 Main Street', city: 'Albany', zip: '12207', state: 'NY' }, storeId: 1 }, t);
  assert.strictEqual(noConsent.status, 400, 'the customer must agree to delivery');
  const placed = await json('POST', '/api/account/orders', { items: ['OG-002'], fulfilment: 'delivery', address: { line1: '14 Main Street', city: 'Albany', zip: '12207', state: 'NY' }, storeId: 1, deliveryConsent: true }, t);
  assert.strictEqual(placed.status, 201, JSON.stringify(placed.body));
  assert.strictEqual(placed.body.fulfilment, 'delivery');
  const early = await json('POST', `/api/v1/orders/${placed.body.id}/fulfil`, { paymentMethod: 'cash', idScan: ID_CARD }, admin);
  assert.strictEqual(early.status, 409, 'not handed over before it is dispatched');
  const noDriver = await json('POST', `/api/v1/orders/${placed.body.id}/dispatch`, {}, admin);
  assert.strictEqual(noDriver.status, 400, 'a driver name is needed to send it out');
  const dispatch = await json('POST', `/api/v1/orders/${placed.body.id}/dispatch`, { driver: 'Dana R', driverId: 'EMP-42' }, admin);
  assert.strictEqual(dispatch.status, 200);
  assert.strictEqual(dispatch.body.status, 'out_for_delivery');
  assert.strictEqual((await json('POST', '/api/account/orders/' + placed.body.id + '/cancel', undefined, t)).status, 409, 'cannot cancel once it is on its way');
  const done = await json('POST', `/api/v1/orders/${placed.body.id}/fulfil`, { paymentMethod: 'cash', idScan: ID_CARD }, admin);
  assert.strictEqual(done.status, 200, 'handed over at the door');
  await json('PUT', '/api/v1/stores/1/features', { delivery: false }, admin);
});

// ---------- state tracking queue ----------
test('every completed sale joins the state tracking queue, with no names', async () => {
  const q = await json('GET', '/api/v1/compliance/queue', undefined, admin);
  assert.strictEqual(q.status, 200);
  assert.ok(q.body.waiting > 0 && q.body.sending === 'not_connected');
  assert.ok(!JSON.stringify(q.body).includes('Jane'), 'no customer names in the queue');
  const csv = await fetch(base + '/api/v1/compliance/queue.csv', { headers: admin });
  assert.strictEqual(csv.status, 200);
  const text = await csv.text();
  assert.match(text, /^Date,Sale #,Store,SKU,Product,Grams,Units,Price,Discount,Payment/);
  const send = await json('POST', '/api/v1/compliance/send', {}, admin);
  assert.strictEqual(send.status, 200);
  assert.ok(send.body.notConfigured > 0 && send.body.sent === 0, 'nothing is sent until a store connects its tracking account');
});

test('the console can show the support contact', async () => {
  process.env.SUPPORT_EMAIL = 'help@greenspot.example';
  try {
    const owner = await json('POST', '/api/v1/session/login', { email: 'owner@acme.example', password: 'owner-password-1' });
    assert.strictEqual((await json('GET', '/api/v1/session', undefined, bearer(owner.body.token))).body.supportEmail, 'help@greenspot.example');
  } finally {
    delete process.env.SUPPORT_EMAIL;
  }
});

// ---------- ID scan at the register is required ----------
test('a register sale without an ID scan is refused', async () => {
  const before = await qtyOf('OG-002');
  const r = await json('POST', '/api/v1/checkout', { items: ['OG-002'], paymentMethod: 'cash', storeId: 1 }, admin);
  assert.strictEqual(r.status, 400);
  assert.strictEqual(await qtyOf('OG-002'), before);
});

// ---------- delivery only within the store's state ----------
test('customers see whether delivery is on, and delivery addresses must be in the store state', async () => {
  await confirmSetup(1, DELIVERY_SETUP);
  await json('PUT', '/api/v1/stores/1/features', { delivery: true }, admin);
  const opts = await json('GET', '/api/account/options?storeId=1');
  assert.deepStrictEqual(opts.body, { delivery: true, storeState: 'NY', medical: false, medicalDelivery: false });
  const made = await json('POST', '/api/account/register', account('statecheck'));
  const wrong = await json('POST', '/api/account/orders', { items: ['OG-002'], fulfilment: 'delivery', address: { line1: '14 Main Street', city: 'Miami', zip: '33101', state: 'NJ' }, storeId: 1 }, bearer(made.body.token));
  assert.strictEqual(wrong.status, 400);
  await json('PUT', '/api/v1/stores/1/features', { delivery: false }, admin);
  assert.strictEqual((await json('GET', '/api/account/options?storeId=1')).body.delivery, false);
});

// ---------- weekly summary ----------
test('the weekly summary goes to the owner\'s recipients only when the scheduler knows the secret', async () => {
  const owner = await json('POST', '/api/v1/session/login', { email: 'owner@acme.example', password: 'owner-password-1' });
  const me = bearer(owner.body.token);
  assert.strictEqual((await json('PUT', '/api/v1/summary-recipients', { emails: ['a@b.example', 'not-an-email'] }, me)).status, 400);
  const saved = await json('PUT', '/api/v1/summary-recipients', { emails: ['Owner@Acme.example'] }, me);
  assert.deepStrictEqual(saved.body.emails, ['owner@acme.example']);
  const sent = [];
  setTransport(async m => { sent.push(m); return { sent: true }; });
  process.env.REPORT_CRON_TOKEN = 'cron-secret-1';
  try {
    assert.strictEqual((await json('POST', '/api/v1/reports/send-weekly', {}, { 'X-Report-Token': 'wrong' })).status, 401);
    const ok = await json('POST', '/api/v1/reports/send-weekly', {}, { 'X-Report-Token': 'cron-secret-1' });
    assert.strictEqual(ok.body.sent, 1);
    assert.strictEqual(ok.body.failed, 0);
    assert.strictEqual(ok.body.demo, false);
    assert.strictEqual(sent[0].to, 'owner@acme.example');
    assert.match(sent[0].text, /Revenue before tax/);
  } finally {
    setTransport(null);
    delete process.env.REPORT_CRON_TOKEN;
  }
});

// ---------- Green Spot CS page ----------
test('the CS overview needs the Green Spot admin key, and shows features with the notes behind them', async () => {
  const owner = await json('POST', '/api/v1/session/login', { email: 'owner@acme.example', password: 'owner-password-1' });
  assert.strictEqual((await json('GET', '/api/v1/cs/overview', undefined, bearer(owner.body.token))).status, 401, 'owners cannot open CS');
  const r = await json('GET', '/api/v1/cs/overview', undefined, admin);
  assert.strictEqual(r.status, 200);
  assert.ok(r.body.checklist.items.length >= 6);
  assert.strictEqual(typeof r.body.checklist.ready, 'boolean');
  assert.ok(r.body.stores.every(st => 'features' in st && 'rules' in st));
  await confirmSetup(1, DELIVERY_SETUP);
  const noted = await json('PUT', '/api/v1/stores/1/features', { delivery: true, note: 'Owner asked; state rules checked' }, admin);
  assert.strictEqual(noted.status, 200);
  const after = await json('GET', '/api/v1/cs/overview', undefined, admin);
  assert.ok(after.body.changes.some(c => c.note === 'Owner asked; state rules checked' && c.change.delivery === true));
  await json('PUT', '/api/v1/stores/1/features', { delivery: false, note: 'Turned back off after the test' }, admin);
});

// ---------- sales wait for confirmed state rules ----------
test('no sales until Green Spot confirms a store\'s rules, with the figures and the official source', async () => {
  delete process.env.SALES_RULES_CHECK;
  try {
    const made = (await json('POST', '/api/v1/stores', { name: 'Gate Test', state: 'NY' }, admin)).body;
    await json('POST', '/api/v1/inventory', { sku: 'GATE-1', strain: 'Gate Lot', quantity: 100, price: 10, labResult: 'Pass', storeId: made.id }, admin);
    const sell = () => json('POST', '/api/v1/checkout', { items: ['GATE-1'], paymentMethod: 'cash', idScan: ID_CARD, storeId: made.id }, admin);
    const blocked = await sell();
    assert.strictEqual(blocked.status, 409);
    assert.match(blocked.body.error, /not open/);
    const owner = await json('POST', '/api/v1/session/login', { email: 'owner@acme.example', password: 'owner-password-1' });
    const ownerTry = await json('PUT', `/api/v1/stores/${made.id}/rules`, { ageMin: 21, onlinePurchaseLimitGrams: 28, taxRate: 0.13, source: 'https://cannabis.ny.gov/adult-use' }, bearer(owner.body.token));
    assert.strictEqual(ownerTry.status, 401, 'owners cannot confirm rules');
    const noSource = await json('PUT', `/api/v1/stores/${made.id}/rules`, { ageMin: 21, onlinePurchaseLimitGrams: 28, taxRate: 0.13, source: 'cannabis.ny.gov' }, admin);
    assert.strictEqual(noSource.status, 400, 'a source link is required');
    const badTax = await json('PUT', `/api/v1/stores/${made.id}/rules`, { ageMin: 21, onlinePurchaseLimitGrams: 28, taxRate: 13, source: 'https://cannabis.ny.gov/adult-use' }, admin);
    assert.strictEqual(badTax.status, 400, 'tax is a fraction, so 13 is refused');
    const ok = await json('PUT', `/api/v1/stores/${made.id}/rules`, { ageMin: 21, onlinePurchaseLimitGrams: 28, taxRate: 0.13, source: 'https://cannabis.ny.gov/adult-use', note: 'Checked the source on the 19th' }, admin);
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.body.rules.verified, true);
    assert.strictEqual(ok.body.rules.taxRate, 0.13);
    assert.strictEqual(ok.body.salesOpen, true);
    const sale = await sell();
    assert.strictEqual(sale.status, 200, JSON.stringify(sale.body));
    assert.strictEqual(sale.body.taxRate, 0.13, 'the confirmed rate is used');
    const moved = await json('PUT', `/api/v1/stores/${made.id}`, { state: 'NJ' }, admin);
    assert.strictEqual(moved.status, 200);
    assert.strictEqual(moved.body.salesOpen, false, 'a new state needs its rules confirmed again');
  } finally {
    process.env.SALES_RULES_CHECK = 'off';
  }
});

test('research suggestions show on the CS page but do not open sales', async () => {
  delete process.env.SALES_RULES_CHECK;
  try {
    const made = (await json('POST', '/api/v1/stores', { name: 'Suggest Test', state: 'NY' }, admin)).body;
    const cs = await json('GET', '/api/v1/cs/overview', undefined, admin);
    const row = cs.body.stores.find(st => st.id === made.id);
    assert.strictEqual(row.suggested.ageMin, 21);
    assert.strictEqual(row.suggested.taxRate, 0.13);
    assert.strictEqual(row.salesOpen, false, 'a suggestion alone does not open sales');
    assert.strictEqual(row.rules.verified, false);
  } finally {
    process.env.SALES_RULES_CHECK = 'off';
  }
});

test('confirmed rules copy to stores in the same state only, and store issues reach CS', async () => {
  delete process.env.SALES_RULES_CHECK;
  try {
    const a = (await json('POST', '/api/v1/stores', { name: 'Copy A', state: 'NY' }, admin)).body;
    const b = (await json('POST', '/api/v1/stores', { name: 'Copy B', state: 'NY' }, admin)).body;
    const c = (await json('POST', '/api/v1/stores', { name: 'Copy C', state: 'NJ' }, admin)).body;
    const rules = { ageMin: 21, onlinePurchaseLimitGrams: 84, taxRate: 0.13, source: 'https://cannabis.ny.gov/', note: 'checked' };
    assert.strictEqual((await json('PUT', `/api/v1/stores/${a.id}/rules`, rules, admin)).status, 200);
    const copy = await json('POST', '/api/v1/cs/rules/copy', { fromStoreId: a.id, toStoreIds: [b.id, c.id] }, admin);
    assert.strictEqual(copy.status, 200);
    assert.deepStrictEqual(copy.body.copied.map(x => x.id), [b.id]);
    assert.strictEqual(copy.body.skipped[0].id, c.id, 'a store in another state is skipped');
    const cs = (await json('GET', '/api/v1/cs/overview', undefined, admin)).body;
    assert.strictEqual(cs.stores.find(x => x.id === b.id).salesOpen, true);
    assert.strictEqual(cs.stores.find(x => x.id === c.id).salesOpen, false);

    // A store writes in; CS sees it and replies
    const ownerLogin = await json('POST', '/api/v1/session/login', { email: 'owner@acme.example', password: 'owner-password-1' });
    const issue = await json('POST', '/api/v1/support-issues', { storeId: a.id, subject: 'Tax on receipt', text: 'Receipt shows 15 percent' }, bearer(ownerLogin.body.token));
    assert.strictEqual(issue.status, 201, JSON.stringify(issue.body));
    const list = await json('GET', '/api/v1/cs/issues', undefined, admin);
    const found = list.body.find(i => i.id === issue.body.id);
    assert.ok(found, 'CS sees the issue');
    assert.strictEqual(found.store, 'Copy A');
    const reply = await json('POST', `/api/v1/cs/issues/${issue.body.id}/reply`, { text: 'Fixed, confirm the new tax', status: 'waiting' }, admin);
    assert.strictEqual(reply.status, 200);
    assert.strictEqual(reply.body.status, 'waiting');
    const mine = await json('GET', '/api/v1/support-issues', undefined, bearer(ownerLogin.body.token));
    assert.ok(mine.body.some(i => i.id === issue.body.id && i.messages.length === 2), 'the store sees CS replies');
  } finally {
    process.env.SALES_RULES_CHECK = 'off';
  }
});

test('a customer can ask the store a question, and sees the reply', async () => {
  const reg = await json('POST', '/api/account/register', account('question'));
  assert.strictEqual(reg.status, 201, JSON.stringify(reg.body));
  const headers = bearer(reg.body.token);
  const asked = await json('POST', '/api/account/issues', { subject: 'Is my order ready?', text: 'I placed an order this morning.' }, headers);
  assert.strictEqual(asked.status, 201, JSON.stringify(asked.body));
  assert.strictEqual(asked.body.status, 'open');
  const empty = await json('POST', '/api/account/issues', { subject: '', text: '' }, headers);
  assert.strictEqual(empty.status, 400);
  const other = await json('POST', '/api/account/register', account('question-other'));
  const theirs = await json('GET', '/api/account/issues', undefined, bearer(other.body.token));
  assert.strictEqual(theirs.body.length, 0, 'a customer sees only their own questions');
  const mine = await json('GET', '/api/account/issues', undefined, headers);
  assert.strictEqual(mine.body.length, 1);
  await json('POST', `/api/v1/cs/issues/${asked.body.id}/reply`, { text: 'Yes, it is ready at Spot 3.', status: 'resolved' }, admin);
  const after = await json('GET', '/api/account/issues', undefined, headers);
  assert.strictEqual(after.body[0].status, 'resolved');
  assert.strictEqual(after.body[0].messages[1].text, 'Yes, it is ready at Spot 3.');
});

test('medical sales need the switch, a medical tax rate, and a registry ID; the purchase limit applies to every sale', async () => {
  delete process.env.SALES_RULES_CHECK;
  try {
    const made = (await json('POST', '/api/v1/stores', { name: 'Medical Test', state: 'NY' }, admin)).body;
    const rules = { ageMin: 21, onlinePurchaseLimitGrams: 84, taxRate: 0.13, source: 'https://cannabis.ny.gov/', note: 'test' };
    await json('PUT', `/api/v1/stores/${made.id}/rules`, rules, admin);
    await json('POST', '/api/v1/inventory', { sku: 'MED-1', strain: 'Med Lot', quantity: 500, price: 10, labResult: 'Pass', category: 'flower', storeId: made.id }, admin);
    const sale = body => json('POST', '/api/v1/checkout', { items: [{ sku: 'MED-1', grams: 10 }], paymentMethod: 'cash', idScan: ID_CARD, storeId: made.id, ...body }, admin);
    const medBody = { medical: { registryId: 'MMP-123456-7890', role: 'patient', supplyGrams: 120, verifiedInSystem: true } };

    // Adult-use sale over the 84 g limit is refused
    const big = await json('POST', '/api/v1/checkout', { items: [{ sku: 'MED-1', grams: 90 }], paymentMethod: 'cash', idScan: ID_CARD, storeId: made.id }, admin);
    assert.strictEqual(big.status, 409);
    assert.match(big.body.error, /limit per transaction is 84 g/);

    // Medical is off until CS switches it on
    assert.strictEqual((await sale(medBody)).status, 409);
    // The switch cannot go on until the medical setup questions are confirmed
    const tooEarly = await json('PUT', `/api/v1/stores/${made.id}/features`, { medical: true }, admin);
    assert.strictEqual(tooEarly.status, 409);
    assert.match(tooEarly.body.error, /medical sales tax rate/i);
    await confirmSetup(made.id, MEDICAL_SETUP);
    assert.strictEqual((await json('PUT', `/api/v1/stores/${made.id}/features`, { medical: true }, admin)).status, 200);

    const unchecked = await sale({ medical: { registryId: 'MMP-123456-7890', role: 'patient', supplyGrams: 120 } });
    assert.strictEqual(unchecked.status, 400, 'staff must confirm the registry check in the state system');
    assert.match(unchecked.body.error, /state dispensing system/);
    // Registry ID and role are required
    assert.strictEqual((await sale({ medical: { registryId: 'x', role: 'patient', supplyGrams: 120 } })).status, 400);
    assert.strictEqual((await sale({ medical: { registryId: 'MMP-123456-7890', role: 'friend', supplyGrams: 120 } })).status, 400);
    // A supply that is not a real number would switch off the certified-supply limit
    assert.strictEqual((await sale({ medical: { registryId: 'MMP-123456-7890', role: 'patient', supplyGrams: 'Infinity', verifiedInSystem: true } })).status, 400);

    // A good medical sale: medical tax rate, last four of the ID only, allowed up to the certified supply
    const ok = await json('POST', '/api/v1/checkout', { items: [{ sku: 'MED-1', grams: 100 }], paymentMethod: 'cash', idScan: ID_CARD, storeId: made.id, ...medBody }, admin);
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
    assert.strictEqual(ok.body.saleType, 'medical');
    assert.strictEqual(ok.body.taxRate, 0.0315);
    assert.strictEqual(ok.body.medical.registryLast4, '7890');
    assert.ok(!JSON.stringify(ok.body).includes('MMP-123456'), 'the full registry ID is not stored');

    // Over the certified supply is refused
    const over = await json('POST', '/api/v1/checkout', { items: [{ sku: 'MED-1', grams: 130 }], paymentMethod: 'cash', idScan: ID_CARD, storeId: made.id, ...medBody }, admin);
    assert.strictEqual(over.status, 409);
  } finally {
    process.env.SALES_RULES_CHECK = 'off';
  }
});

test('medical online orders: pickup needs the medical tax and the registry; delivery needs its own CS confirmation', async () => {
  delete process.env.SALES_RULES_CHECK;
  try {
    const made = (await json('POST', '/api/v1/stores', { name: 'Medical Online', state: 'NY' }, admin)).body;
    const rules = { ageMin: 21, onlinePurchaseLimitGrams: 84, taxRate: 0.13, source: 'https://cannabis.ny.gov/', note: 'test' };
    await json('PUT', `/api/v1/stores/${made.id}/rules`, rules, admin);
    await json('POST', '/api/v1/inventory', { sku: 'MOL-1', strain: 'Med Online Lot', quantity: 500, price: 10, labResult: 'Pass', category: 'flower', storeId: made.id }, admin);
    await confirmSetup(made.id, { ...MEDICAL_SETUP, ...DELIVERY_SETUP });
    await json('PUT', `/api/v1/stores/${made.id}/features`, { medical: true, delivery: true }, admin);
    const reg = await json('POST', '/api/account/register', account('medonline'));
    const h = bearer(reg.body.token);
    const medical = { registryId: 'MMP-99887766', role: 'patient', supplyGrams: 100 };
    const medicalChecked = { ...medical, verifiedInSystem: true };
    const pick = await json('POST', '/api/account/orders', { items: [{ sku: 'MOL-1', qty: 2 }], medical, storeId: made.id }, h);
    assert.strictEqual(pick.status, 201, JSON.stringify(pick.body));
    assert.strictEqual(pick.body.saleType, 'medical');
    const addr = { line1: '1 Main Street', city: 'Brooklyn', zip: '11201', state: 'NY' };
    const deliv = await json('POST', '/api/account/orders', { items: [{ sku: 'MOL-1', qty: 1 }], fulfilment: 'delivery', address: addr, medical, storeId: made.id, deliveryConsent: true }, h);
    assert.strictEqual(deliv.status, 409, 'medical delivery is blocked until CS confirms it');
    await confirmSetup(made.id, { medical_delivery: true });
    const deliv2 = await json('POST', '/api/account/orders', { items: [{ sku: 'MOL-1', qty: 1 }], fulfilment: 'delivery', address: addr, medical: medicalChecked, storeId: made.id, deliveryConsent: true }, h);
    assert.strictEqual(deliv2.status, 201, JSON.stringify(deliv2.body));
    const opts = await json('GET', `/api/account/options?storeId=${made.id}`, undefined, {});
    assert.strictEqual(opts.body.medical, true);
    assert.strictEqual(opts.body.medicalDelivery, true);
    // Handover needs the last four digits to match
    await json('POST', '/api/orders/arrive', { spotNumber: pick.body.spotNumber }, admin);
    const notChecked = await json('POST', `/api/v1/orders/${pick.body.id}/fulfil`, { paymentMethod: 'cash', idScan: ID_CARD, registryLast4: '7766' }, admin);
    assert.strictEqual(notChecked.status, 400, 'handover needs the state system check');
    const wrong = await json('POST', `/api/v1/orders/${pick.body.id}/fulfil`, { paymentMethod: 'cash', idScan: ID_CARD, registryLast4: '0000', verifiedInSystem: true }, admin);
    assert.strictEqual(wrong.status, 400);
    const right = await json('POST', `/api/v1/orders/${pick.body.id}/fulfil`, { paymentMethod: 'cash', idScan: ID_CARD, registryLast4: '7766', verifiedInSystem: true }, admin);
    assert.strictEqual(right.status, 200, JSON.stringify(right.body));
    assert.strictEqual(right.body.taxRate, 0.0315);
  } finally {
    process.env.SALES_RULES_CHECK = 'off';
  }
});

test('online pickup: inside at the counter, or curbside in my spot (customer taps I am here)', async () => {
  delete process.env.SALES_RULES_CHECK;
  try {
    const made = (await json('POST', '/api/v1/stores', { name: 'Curbside Test', state: 'NY' }, admin)).body;
    const rules = { ageMin: 21, onlinePurchaseLimitGrams: 84, taxRate: 0.13, source: 'https://cannabis.ny.gov/', note: 'test' };
    await json('PUT', `/api/v1/stores/${made.id}/rules`, rules, admin);
    await json('POST', '/api/v1/inventory', { sku: 'CURB-1', strain: 'Curb Lot', quantity: 200, price: 10, labResult: 'Pass', storeId: made.id }, admin);
    const reg = await json('POST', '/api/account/register', account('curbside'));
    const h = bearer(reg.body.token);
    const inside = await json('POST', '/api/account/orders', { items: [{ sku: 'CURB-1', qty: 1 }], pickupType: 'inside', storeId: made.id }, h);
    assert.strictEqual(inside.status, 201);
    assert.strictEqual(inside.body.pickupType, 'inside');
    const curb = await json('POST', '/api/account/orders', { items: [{ sku: 'CURB-1', qty: 1 }], pickupType: 'curbside', storeId: made.id }, h);
    assert.strictEqual(curb.body.pickupType, 'curbside');
    const early = await json('POST', `/api/account/orders/${inside.body.id}/arrived`, undefined, h);
    assert.strictEqual(early.status, 409, 'only curbside orders can be marked I am here');
    const here = await json('POST', `/api/account/orders/${curb.body.id}/arrived`, undefined, h);
    assert.strictEqual(here.status, 200);
    assert.strictEqual(here.body.status, 'arrived');
    const other = await json('POST', '/api/account/register', account('curbside-other'));
    const notYours = await json('POST', `/api/account/orders/${curb.body.id}/arrived`, undefined, bearer(other.body.token));
    assert.strictEqual(notYours.status, 404);
  } finally {
    process.env.SALES_RULES_CHECK = 'off';
  }
});

test('setup answers need a source, lose confirmation when changed, and the concentrate limit applies to concentrate lots', async () => {
  delete process.env.SALES_RULES_CHECK;
  try {
    const made = (await json('POST', '/api/v1/stores', { name: 'Setup Test', state: 'NY' }, admin)).body;
    const rules = { ageMin: 21, onlinePurchaseLimitGrams: 84, taxRate: 0.13, source: 'https://cannabis.ny.gov/', note: 'test' };
    await json('PUT', `/api/v1/stores/${made.id}/rules`, rules, admin);
    const noSource = await json('PUT', `/api/v1/store-setup/${made.id}/medical_min_age`, { value: 21, source: '' }, admin);
    assert.strictEqual(noSource.status, 400, 'a source is required');
    await confirmSetup(made.id, { concentrate_limit: 24 });
    const changed = await json('PUT', `/api/v1/store-setup/${made.id}/concentrate_limit`, { value: 30, source: 'State page, revised' }, admin);
    const row = changed.body.items.find(i => i.id === 'concentrate_limit');
    assert.strictEqual(row.status, 'answered', 'a changed answer needs confirming again');
    await json('POST', '/api/v1/inventory', { sku: 'CONC-1', strain: 'Concentrate Lot', quantity: 200, price: 10, labResult: 'Pass', category: 'concentrate', storeId: made.id }, admin);
    await json('POST', '/api/v1/inventory', { sku: 'FLOW-1', strain: 'Flower Lot', quantity: 200, price: 10, labResult: 'Pass', category: 'flower', storeId: made.id }, admin);
    // Confirmed limit is still 24, so 30 g of concentrate is refused
    const conc = await json('POST', '/api/v1/checkout', { items: [{ sku: 'CONC-1', grams: 30 }], paymentMethod: 'cash', idScan: ID_CARD, storeId: made.id }, admin);
    assert.strictEqual(conc.status, 409);
    assert.match(conc.body.error, /Concentrates in this sale are 30 g/);
    const flower = await json('POST', '/api/v1/checkout', { items: [{ sku: 'FLOW-1', grams: 30 }], paymentMethod: 'cash', idScan: ID_CARD, storeId: made.id }, admin);
    assert.strictEqual(flower.status, 200, 'flower is not counted against the concentrate limit');
    const cs = await json('GET', '/api/v1/cs/setup', undefined, admin);
    assert.ok(cs.body.find(x => x.storeId === made.id), 'CS sees setup answers for every store');
  } finally {
    process.env.SALES_RULES_CHECK = 'off';
  }
});

test('state facts are served with their source, and unknown states say so', async () => {
  const ny = await json('GET', '/api/v1/state-facts/NY', undefined, admin);
  assert.strictEqual(ny.status, 200);
  assert.strictEqual(ny.body.facts.taxRate, 0.13);
  assert.match(ny.body.facts.source, /^https:\/\//);
  const other = await json('GET', '/api/v1/state-facts/WY', undefined, admin);
  assert.strictEqual(other.body.facts, null);
  const bad = await json('GET', '/api/v1/state-facts/ZZ', undefined, admin);
  assert.strictEqual(bad.status, 400);
});

test('stock import: check first, then import; SKUs update in place; problems block unless good rows are chosen', async () => {
  const made = (await json('POST', '/api/v1/stores', { name: 'Import Test', state: 'NY' }, admin)).body;
  const csv = 'SKU,Product,Qty (g),Price,Type,Lab Result\nIMP-1,"Blue, Dream",500,12,flower,Pass\nIMP-2,Live Rosin,80,30,concentrate,Pass\nIMP-3,,10,5,flower,Pass\n';
  const check = await json('POST', '/api/v1/inventory/import/check', { csv, storeId: made.id }, admin);
  assert.strictEqual(check.status, 200);
  assert.strictEqual(check.body.summary.problems, 1);
  assert.strictEqual(check.body.rows[0].action, 'add');
  const blocked = await json('POST', '/api/v1/inventory/import', { csv, storeId: made.id }, admin);
  assert.strictEqual(blocked.status, 400, 'problems block the import');
  const partial = await json('POST', '/api/v1/inventory/import', { csv, storeId: made.id, skipProblems: true }, admin);
  assert.strictEqual(partial.body.added, 2);
  const again = await json('POST', '/api/v1/inventory/import', { csv: 'SKU,Product,Qty (g),Price,Type\nIMP-1,Blue Dream,450,12,flower\n', storeId: made.id }, admin);
  assert.strictEqual(again.body.updated, 1, 'existing SKU is updated, not duplicated');
  const stock = (await json('GET', '/api/v1/inventory', undefined, admin)).body.filter(i => i.storeId === made.id);
  assert.strictEqual(stock.length, 2);
  assert.strictEqual(stock.find(i => i.sku === 'IMP-1').quantity, 450);
});

test('compliance records: sales, stock, setup and rules are recorded; the chain verifies; medical log keeps the last four only', async () => {
  const made = (await json('POST', '/api/v1/stores', { name: 'Records Test', state: 'NY' }, admin)).body;
  await json('PUT', `/api/v1/stores/${made.id}/rules`, { ageMin: 21, onlinePurchaseLimitGrams: 84, taxRate: 0.13, source: 'https://cannabis.ny.gov/', note: 'test' }, admin);
  await json('POST', '/api/v1/inventory', { sku: 'REC-1', strain: 'Rec Lot', quantity: 300, price: 10, labResult: 'Pass', storeId: made.id }, admin);
  await confirmSetup(made.id, MEDICAL_SETUP);
  assert.strictEqual((await json('PUT', `/api/v1/stores/${made.id}/features`, { medical: true }, admin)).status, 200);
  const sale = await json('POST', '/api/v1/checkout', {
    items: [{ sku: 'REC-1', grams: 10 }], paymentMethod: 'cash', idScan: ID_CARD, storeId: made.id,
    medical: { registryId: 'MMP-998877-4321', role: 'patient', supplyGrams: 120, verifiedInSystem: true },
  }, admin);
  assert.strictEqual(sale.status, 200);

  const recs = (await json('GET', `/api/v1/compliance/records?storeId=${made.id}`, undefined, admin)).body;
  const kinds = new Set(recs.items.map(r => r.kind));
  for (const k of ['sale', 'stock_added', 'setup_answer', 'setup_confirmed', 'rules_confirmed', 'features_changed']) {
    assert.ok(kinds.has(k), `missing record kind ${k}`);
  }
  const saleRec = recs.items.find(r => r.kind === 'sale');
  assert.strictEqual(saleRec.details.medical.registryLast4, '4321');
  assert.ok(!JSON.stringify(recs.items).includes('MMP-998877-4321'), 'the full registry ID is never stored');

  // Tagging an untagged lot is checked first, then recorded with the old and new category
  const lot = (await json('GET', '/api/v1/inventory', undefined, admin)).body.find(i => i.sku === 'REC-1');
  assert.ok(!lot.category, 'the lot starts untagged');
  assert.strictEqual((await json('POST', '/api/v1/inventory/tag', { changes: [{ id: lot.id, category: 'edibles' }] }, admin)).status, 400);
  assert.strictEqual((await json('POST', '/api/v1/inventory/tag', { changes: [{ id: lot.id, category: 'flower' }] }, admin)).body.updated, 1);
  const tagRec = (await json('GET', '/api/v1/compliance/records?kind=stock_tagged', undefined, admin)).body.items.find(r => r.details.sku === 'REC-1');
  assert.strictEqual(tagRec.details.from, null);
  assert.strictEqual(tagRec.details.to, 'flower');

  // The chain checks out, and the medical log and the records export keep only the last four
  const verify = (await json('GET', '/api/v1/compliance/records/verify', undefined, admin)).body;
  assert.strictEqual(verify.ok, true);
  const csv = await (await fetch(base + `/api/v1/reports/medical-log.csv?storeId=${made.id}`, { headers: admin })).text();
  assert.match(csv, /4321/);
  assert.ok(!csv.includes('MMP-998877-4321'));
  const exported = (await json('GET', '/api/v1/compliance/records?kind=report_exported', undefined, admin)).body;
  assert.ok(exported.items.some(r => r.details.report === 'medical-log'), 'the medical log export is itself recorded');
});

test('compliance record check: the checkpoint is recorded and holds the latest hash', async () => {
  const before = (await json('GET', '/api/v1/compliance/records/verify', undefined, admin)).body;
  const check = (await json('POST', '/api/v1/compliance/anchor', undefined, admin)).body;
  assert.strictEqual(check.ok, true);
  assert.strictEqual(check.latestHash, before.latestHash, 'the checkpoint carries the hash that was current before it');
  const recorded = (await json('GET', '/api/v1/compliance/records?kind=record_check_emailed', undefined, admin)).body;
  assert.ok(recorded.items.length >= 1, 'the checkpoint itself is in the record');
});

test('leadership report: staff only, right shape, day range honored', async () => {
  const anon = await json('GET', '/api/v1/reports/leadership?days=7');
  assert.strictEqual(anon.status, 401, 'no token, no report');
  const r = await json('GET', '/api/v1/reports/leadership?days=7', undefined, admin);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.daily.length, 7, 'seven days of data');
  for (const key of ['kpis', 'stores', 'topProducts', 'paymentMix', 'inventory', 'compliance', 'alerts']) {
    assert.ok(key in r.body, `missing ${key}`);
  }
  assert.strictEqual(typeof r.body.kpis.revenue, 'number');
  const bad = await json('GET', '/api/v1/reports/leadership?from=2026-13-40&to=2026-12-19', undefined, admin);
  assert.strictEqual(bad.status, 400);
});

test('stock is private: an outside visitor cannot read stock from any store', async () => {
  assert.strictEqual((await json('GET', '/api/v1/inventory')).status, 401);
  assert.strictEqual((await json('GET', '/api/v1/inventory/1')).status, 401);
});
