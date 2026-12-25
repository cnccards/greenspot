// The request-a-demo form: real contacts only, and no flooding from one contact.
const crypto = require('crypto');
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.FILE_STORE = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { test, before, after } = require('node:test');
const assert = require('node:assert');

let server, base;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
after(() => new Promise(resolve => server.close(resolve)));
const send = contact => fetch(base + '/api/v1/demo-requests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Ana', store: 'Ana Shop', contact }) });

test('a demo request needs a real email or a phone number with area code', async () => {
  assert.strictEqual((await send('not-an-email-@@')).status, 400);
  assert.strictEqual((await send('555-0199')).status, 400);
  assert.strictEqual((await send('ana@example.com')).status, 201);
  assert.strictEqual((await send('(313) 555-0199')).status, 201);
});

test('one contact can send only a few demo requests in ten minutes', async () => {
  const statuses = [];
  for (let i = 0; i < 6; i++) statuses.push((await send('flood@example.com')).status);
  assert.deepStrictEqual(statuses.slice(0, 5), [201, 201, 201, 201, 201]);
  assert.strictEqual(statuses[5], 429);
});
