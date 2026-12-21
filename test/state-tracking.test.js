const { test } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { encryptSecret } = require('../lib/secrets');
const { buildReceipt, sendQueueItem, trackingConfig, setTransport } = require('../lib/state-tracking');

const item = {
  id: 7, storeId: 1,
  sale: { date: '2026-12-21', lines: [{ sku: 'BLUE-1', grams: 3.5, price: 40 }] },
};
const cfg = { state: 'MI', license: 'AB-123', vendorKey: 'vendor-key-123', userKey: 'user-key-456', tagFor: sku => (sku === 'BLUE-1' ? '1A4000000000000000001234' : null) };

test('a sale without a state package tag is reported, not sent', async () => {
  let called = false;
  setTransport(async () => { called = true; return { ok: true }; });
  try {
    const out = await sendQueueItem(item, { ...cfg, tagFor: () => null });
    assert.strictEqual(out.status, 'failed');
    assert.match(out.error, /BLUE-1/);
    assert.strictEqual(called, false);
  } finally { setTransport(null); }
});

test('a sale is sent to the Michigan receipts endpoint with the license and auth', async () => {
  let seen = null;
  setTransport(async req => { seen = req; return { ok: true, status: 200 }; });
  try {
    const out = await sendQueueItem(item, cfg);
    assert.strictEqual(out.status, 'sent');
    assert.match(seen.url, /^https:\/\/api-mi\.metrc\.com\/sales\/v2\/receipts\?licenseNumber=AB-123$/);
    assert.match(seen.headers.Authorization, /^Basic /);
    assert.strictEqual(seen.body[0].Transactions[0].PackageLabel, '1A4000000000000000001234');
  } finally { setTransport(null); }
});

test('a rejected sale is marked failed with the status code', async () => {
  setTransport(async () => ({ ok: false, status: 500 }));
  try {
    const out = await sendQueueItem(item, cfg);
    assert.strictEqual(out.status, 'failed');
    assert.match(out.error, /500/);
  } finally { setTransport(null); }
});

test('a store without a connected account is not configured', async () => {
  assert.strictEqual((await sendQueueItem(item, null)).status, 'not_configured');
});

test('saved tracking keys are encrypted at rest and decrypt on the server', () => {
  const st = { tracking: { license: 'AB-123', vendorKey: encryptSecret('vendor-key-123'), userKey: encryptSecret('user-key-456') } };
  assert.ok(!JSON.stringify(st).includes('vendor-key-123'));
  const c = trackingConfig(st, 'MI');
  assert.strictEqual(c.vendorKey, 'vendor-key-123');
  assert.strictEqual(c.license, 'AB-123');
});
