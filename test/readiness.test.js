// The "ready to sell" checklist counts a real lot once it has stock and a Pass lab result.
const crypto = require('crypto');
process.env.ADMIN_TOKEN = 'test-admin-token';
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
const h = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };
const get = p => fetch(base + p, { headers: h }).then(r => r.json());

test('a real lot with stock and a Pass lab result completes the sell-ready step', async () => {
  const before = await get('/api/v1/stores/1/readiness');
  assert.strictEqual(before.items.find(i => i.key === 'stock').done, false);
  const lot = await (await fetch(base + '/api/v1/inventory', { method: 'POST', headers: h, body: JSON.stringify({ sku: 'RD-1', strain: 'Readiness Test', quantity: 50, price: 10 }) })).json();
  const pass = await fetch(base + `/api/v1/inventory/${lot.id}/lab`, { method: 'PUT', headers: h, body: JSON.stringify({ result: 'Pass' }) });
  assert.strictEqual(pass.status, 200);
  const after = await get('/api/v1/stores/1/readiness');
  assert.strictEqual(after.items.find(i => i.key === 'stock').done, true);
});
