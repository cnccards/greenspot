// The owner can send the weekly summary now. It goes only to saved addresses, records when it went, and is refused until an address is saved.
const crypto = require('crypto');
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.FILE_STORE = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
process.env.SMTP_DRY_RUN = 'on';
const { test, before, after } = require('node:test');
const assert = require('node:assert');

let server, base;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
after(() => new Promise(resolve => server.close(resolve)));
const admin = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };
const json = (method, path, body) => fetch(base + path, { method, headers: admin, body: body === undefined ? undefined : JSON.stringify(body) })
  .then(async r => ({ status: r.status, body: await r.json().catch(() => null) }));

test('send now is refused until an owner address is saved', async () => {
  await json('POST', '/api/v1/setup', { setupCode: 'test-admin-token', companyName: 'Weekly Co', storeName: 'Weekly Store', state: 'MI', ownerName: 'Owner', email: 'owner@weekly.example', password: 'weekly-owner-pass' });
  const none = await json('POST', '/api/v1/reports/weekly/send-now', {});
  assert.strictEqual(none.status, 400);
  assert.match(none.body.error, /Save at least one email/);
});

test('after an address is saved, send now reports the result and the last-sent time', async () => {
  const saved = await json('PUT', '/api/v1/summary-recipients', { emails: ['owner@weekly.example'] });
  assert.strictEqual(saved.status, 200);
  const sent = await json('POST', '/api/v1/reports/weekly/send-now', {});
  assert.strictEqual(sent.status, 200);
  assert.strictEqual(typeof sent.body.sent, 'number');
  assert.strictEqual(typeof sent.body.failed, 'number');
  const list = await json('GET', '/api/v1/summary-recipients');
  assert.deepStrictEqual(list.body.emails, ['owner@weekly.example']);
  // Without a working mail setup nothing is delivered, so the last-sent time must not be stamped.
  if (sent.body.sent === 0) assert.strictEqual(list.body.sentAt, null);
  else assert.ok(list.body.sentAt, 'the last-sent time is recorded when something was delivered');
});
