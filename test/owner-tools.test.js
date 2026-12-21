const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.SUPPORT_EMAIL = 'support@example.com';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { app } = require('../server');
const { setTransport } = require('../lib/mailer');
const { ITEM_IDS } = require('../lib/setup');

let server, base;
before(() => new Promise(resolve => {
  server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); });
}));
after(() => new Promise(resolve => server.close(resolve)));

const admin = { 'X-Admin-Token': 'test-admin-token' };
const get = (path, headers = {}) => fetch(base + path, { headers });
const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('the inspector pack is plain text with the chain check and no customer data', async () => {
  const r = await get('/api/v1/compliance/inspector-pack', admin);
  assert.strictEqual(r.status, 200);
  const text = await r.text();
  assert.match(text, /Green Spot inspector pack/);
  assert.match(text, /Chain check: (PASSED|FAILED)/);
  assert.match(text, /No customer names or birth dates/);
});

test('the inspector pack needs staff access', async () => {
  assert.strictEqual((await get('/api/v1/compliance/inspector-pack')).status, 401);
});

test('rule alerts can be emailed to support', async () => {
  const sent = [];
  setTransport(async msg => { sent.push(msg); return { sent: true }; });
  try {
    const r = await post('/api/v1/cs/rule-alerts/email', {}, admin);
    assert.strictEqual(r.status, 200);
    const body = await r.json();
    assert.ok(body.sent >= 1);
    assert.strictEqual(sent[0].to, 'support@example.com');
    assert.match(sent[0].text, /Nebraska|NE:/);
  } finally {
    setTransport(null);
  }
});

test('the tracking vendor access item is part of store setup', () => {
  assert.ok(ITEM_IDS.includes('tracking_access'));
});

test('the session says whether demo data is on', async () => {
  const r = await get('/api/v1/session', admin);
  assert.strictEqual(typeof (await r.json()).demoData, 'boolean');
});
