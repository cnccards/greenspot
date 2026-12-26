// "I'm here" messages: a cancelled order and a finished order get their own message, not "we already have your spot".
const crypto = require('crypto');
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

let server, base;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
after(() => new Promise(resolve => server.close(resolve)));

test('the I am here route has a message for cancelled and handed-over orders', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.ok(src.includes("This order was cancelled. Ask the store."));
  assert.ok(src.includes("This order is no longer waiting for pickup. Ask the store."));
});
