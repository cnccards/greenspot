// Store controls: each store's owner decides what its own managers may do.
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
const login = async (perms, tag, storeIds = [1]) => {
  const role = await call('POST', '/api/v1/roles', { name: 'Controls ' + tag + ' ' + Date.now(), permissions: perms });
  assert.strictEqual(role.status, 201, role.text);
  const email = tag + '-' + Date.now() + '@example.com';
  const made = await call('POST', '/api/v1/staff', { name: 'Controls ' + tag, email, password: 'controls-pass-' + tag + '-1', roleId: role.body.id, storeIds });
  assert.strictEqual(made.status, 201, made.text);
  const res = await call('POST', '/api/v1/session/login', { email, password: 'controls-pass-' + tag + '-1' });
  return { 'Content-Type': 'application/json', Authorization: 'Bearer ' + res.body.token, 'X-Store-Id': '1' };
};

test('a cashier cannot reply to a customer support issue; a customer manager can', async () => {
  const issue = await call('POST', '/api/v1/support-issues', { storeId: 1, subject: 'Pickup question', text: 'When can I come in?' });
  assert.strictEqual(issue.status, 201, issue.text);
  const cashier = await login(['sell', 'pickup'], 'cashier');
  const refused = await call('POST', `/api/v1/support-issues/${issue.body.id}/reply`, { text: 'Any time after 4' }, cashier);
  assert.strictEqual(refused.status, 403, 'cashiers cannot reply: ' + refused.text);
  const manager = await login(['customers_edit'], 'custmgr');
  const ok = await call('POST', `/api/v1/support-issues/${issue.body.id}/reply`, { text: 'Any time after 4' }, manager);
  assert.strictEqual(ok.status, 200, ok.text);
});

test('store controls default to off and only stores_manage can change them', async () => {
  const read = await call('GET', '/api/v1/stores/1/controls');
  assert.strictEqual(read.status, 200, read.text);
  assert.strictEqual(read.body.managerCanEmailSummary, false, 'off by default');
  const manager = await login(['reports_view', 'sell'], 'ctlmgr');
  const tryChange = await call('PUT', '/api/v1/stores/1/controls', { managerCanEmailSummary: true }, manager);
  assert.strictEqual(tryChange.status, 403, 'a manager cannot change their own store controls');
  const bad = await call('PUT', '/api/v1/stores/1/controls', { managerCanEmailSummary: 'yes' });
  assert.strictEqual(bad.status, 400, bad.text);
});

test('a store manager can email one store summary only when the store allows it', async () => {
  const manager = await login(['reports_view', 'sell'], 'sumgrant');
  const q = '?storeId=1&from=2026-12-01&to=2026-12-02';
  const before = await call('POST', '/api/v1/reports/summary/email' + q, { email: 'owner@example.com' }, manager);
  assert.strictEqual(before.status, 403, 'off: ' + before.text);
  const on = await call('PUT', '/api/v1/stores/1/controls', { managerCanEmailSummary: true });
  assert.strictEqual(on.status, 200, on.text);
  const allowed = await call('POST', '/api/v1/reports/summary/email' + q, { email: 'owner@example.com' }, manager);
  assert.notStrictEqual(allowed.status, 403, 'on for this store: ' + allowed.text);
  const companyWide = await call('POST', '/api/v1/reports/summary/email?from=2026-12-01&to=2026-12-02', { email: 'owner@example.com' }, manager);
  assert.strictEqual(companyWide.status, 403, 'all stores at once still needs stores_manage');
  const audit = await call('GET', '/api/v1/compliance/records?limit=200');
  assert.ok(audit.body.items.some(i => i.kind === 'store_controls_changed'), 'the change is recorded');
  await call('PUT', '/api/v1/stores/1/controls', { managerCanEmailSummary: false });
});

// The compliance queue dates a sale by the store's own time zone, not UTC. Run in the evening Detroit time,
// the UTC date is already the next day, so this check is strict at exactly that time.
const { dayOf } = require('../lib/storeday');
test('a sale is queued on the store-local date', async () => {
  assert.strictEqual(dayOf('2026-12-26T02:30:00Z', 'America/Detroit'), '2026-12-25', 'Detroit is still the 25th at 02:30 UTC');
  const sale = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n', paymentMethod: 'cash', storeId: 1 });
  assert.ok(sale.status === 200 || sale.status === 201, "the sample sale goes through: " + sale.text);
  const queue = await call('GET', '/api/v1/compliance/queue');
  const item = queue.body.items.find(q => q.orderId === sale.body.id);
  assert.ok(item, 'the sale is on the queue');
  assert.strictEqual(item.date, dayOf(new Date(), 'America/Detroit'), 'queued on the Detroit date');
});

test('the demo keeps its sample products on', async () => {
  const before = process.env.DEMO_MODE;
  process.env.DEMO_MODE = 'on';
  try {
    const r = await call('PUT', '/api/v1/data/demo', { enabled: false });
    assert.strictEqual(r.status, 409, 'demo mode refuses to remove the sample products: ' + r.text);
    assert.match(r.body.error, /keeps its sample products/);
  } finally {
    if (before === undefined) delete process.env.DEMO_MODE; else process.env.DEMO_MODE = before;
  }
});

// The Overview and the Reports must agree on today's sales once something is refunded.
test('the overview and the reports agree on today after a refund', async () => {
  const SCAN_ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
  const sale = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: SCAN_ID, paymentMethod: 'cash', storeId: 1 });
  assert.ok(sale.status === 200 || sale.status === 201, sale.text);
  const back = await call('POST', `/api/v1/orders/${sale.body.id}/return`, { reason: 'Did not like the strain', refundMethod: 'cash', items: [{ line: 0, grams: 1.5 }] });
  assert.strictEqual(back.status, 201, back.text);
  const dash = await call('GET', '/api/v1/dashboard?storeId=1');
  const day = dash.body.date;
  const summary = await call('GET', `/api/v1/reports/summary?from=${day}&to=${day}&storeId=1`);
  assert.strictEqual(summary.status, 200, summary.text);
  assert.strictEqual(Math.round(dash.body.kpis.salesToday * 100), Math.round(summary.body.summary.total * 100),
    `overview ${dash.body.kpis.salesToday} vs reports ${summary.body.summary.total}`);
  assert.ok(summary.body.summary.returned > 0, 'the refund is shown on the report');
});

test('deals follow discount rights: a store manager can set them, a cashier cannot', async () => {
  const manager = await login(['discounts_edit', 'sell'], 'dealsmgr');
  const ok = await call('PUT', '/api/v1/stores/1/deals', { deals: [{ title: 'Manager deal', detail: 'Any 3.5 g' }] }, manager);
  assert.strictEqual(ok.status, 200, ok.text);
  const cashier = await login(['sell', 'pickup'], 'dealscash');
  const no = await call('PUT', '/api/v1/stores/1/deals', { deals: [{ title: 'Cashier deal', detail: 'x' }] }, cashier);
  assert.strictEqual(no.status, 403, no.text);
});

test('the dashboard and report averages are labelled by what they include', () => {
  const fs = require('fs');
  const path = require('path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.html'), 'utf8');
  assert.ok(html.includes("label: 'Average basket', value: money(k.averageBasket), foot: 'Total with tax, per sale'"));
  assert.ok(html.includes("tile('Average sale (before tax)'"));
});
