const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { createStandIn } = require('../scripts/metrc-stand-in');
const { sendQueueItem, setTransport, authHeader } = require('../lib/state-tracking');

const cfg = { state: 'MI', license: 'LIC-1', vendorKey: 'VENDOR-KEY', userKey: 'USER-KEY' };
const tagFor = sku => (sku === 'NO-TAG' ? null : '1A4000000000000000000001');
let stand, base;

before(() => new Promise(resolve => {
  stand = createStandIn({ vendorKey: 'VENDOR-KEY', userKey: 'USER-KEY', license: 'LIC-1' });
  stand.server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${stand.server.address().port}`; resolve(); });
}));
after(() => { setTransport(null); return new Promise(resolve => stand.server.close(resolve)); });

// Sends through the real HTTP layer to the stand-in, keeping the same method, path, query, headers and body.
function forwardToStandIn() {
  setTransport(async req => {
    const u = new URL(req.url);
    return fetch(base + u.pathname + u.search, { method: req.method, headers: req.headers, body: JSON.stringify(req.body) });
  });
}

const sale = (sku = 'GOOD-SKU') => ({ id: 7, sale: { date: '2026-12-21', lines: [{ sku, grams: 3.5, price: 12 }] } });

test('a complete sale is accepted by the stand-in', async () => {
  forwardToStandIn();
  const before = stand.receipts.length;
  const r = await sendQueueItem(sale(), { ...cfg, tagFor });
  assert.strictEqual(r.status, 'sent', r.error);
  assert.strictEqual(stand.receipts.length, before + 1);
  const got = stand.receipts[stand.receipts.length - 1];
  assert.strictEqual(got.ReceiptNumber, 'GS-7');
  assert.strictEqual(got.Transactions[0].PackageLabel, '1A4000000000000000000001');
});

test('a product without a package tag is never sent', async () => {
  forwardToStandIn();
  const before = stand.receipts.length;
  const r = await sendQueueItem(sale('NO-TAG'), { ...cfg, tagFor });
  assert.strictEqual(r.status, 'failed');
  assert.match(r.error, /package tag/);
  assert.strictEqual(stand.receipts.length, before);
});

test('wrong keys are refused and nothing is stored', async () => {
  forwardToStandIn();
  const before = stand.receipts.length;
  const r = await sendQueueItem(sale(), { ...cfg, userKey: 'WRONG', tagFor });
  assert.strictEqual(r.status, 'failed');
  assert.match(r.error, /401/);
  assert.strictEqual(stand.receipts.length, before);
});

test('a receipt with a bad date or the wrong license is refused with the reason', async () => {
  const res = await fetch(base + '/sales/v2/receipts?licenseNumber=LIC-1', {
    method: 'POST',
    headers: { Authorization: authHeader('VENDOR-KEY', 'USER-KEY'), 'Content-Type': 'application/json' },
    body: JSON.stringify([{ SalesDateTime: '12/21/2026', SalesCustomerType: 'Consumer', ReceiptNumber: 'X', IsFinal: true, LicenseNumber: 'OTHER', Transactions: [{ PackageLabel: '1A', Quantity: 1, UnitOfMeasure: 'Grams', TotalAmount: 1 }] }]),
  });
  assert.strictEqual(res.status, 400);
  const body = await res.json();
  assert.ok(body.errors.some(e => /SalesDateTime/.test(e)));
  assert.ok(body.errors.some(e => /LicenseNumber/.test(e)));
});
