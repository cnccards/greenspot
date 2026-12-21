const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { app } = require('../server');
const { platformFor, storeQueues } = require('../lib/open-items');

let server, base;
before(() => new Promise(resolve => {
  server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); });
}));
after(() => new Promise(resolve => server.close(resolve)));
const admin = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };

test('Michigan has its CS checks; New York\'s check does not apply to Michigan', () => {
  const mi = platformFor('MI').map(i => i.id);
  assert.ok(mi.includes('metrc_fields'));
  assert.ok(!mi.includes('ny_tracking'));
  assert.deepStrictEqual(platformFor('NY').map(i => i.id), ['ny_tracking']);
});

test('store items split into answer-first and confirm-next', () => {
  const q = storeQueues([
    { id: 'a', label: 'A', answered: false, confirmed: false },
    { id: 'b', label: 'B', answered: true, confirmed: false },
    { id: 'c', label: 'C', answered: true, confirmed: true },
  ]);
  assert.deepStrictEqual(q.toAnswer.map(i => i.id), ['a']);
  assert.deepStrictEqual(q.toConfirm.map(i => i.id), ['b']);
  assert.strictEqual(q.count, 2);
});

test('CS can close a platform item with a note and a source, and the close is kept', async () => {
  const bad = await fetch(base + '/api/v1/cs/open-items/metrc_fields', { method: 'PUT', headers: admin, body: JSON.stringify({ done: true }) });
  assert.strictEqual(bad.status, 400, 'a note is required');
  const ok = await fetch(base + '/api/v1/cs/open-items/metrc_fields', { method: 'PUT', headers: admin, body: JSON.stringify({ done: true, note: 'Sandbox login worked and the receipt was accepted', source: 'Michigan sandbox run' }) });
  assert.strictEqual(ok.status, 200);
  const list = await (await fetch(base + '/api/v1/cs/open-items', { headers: admin })).json();
  assert.strictEqual(list.platform.find(i => i.id === 'metrc_fields').done, true);
});

test('CS can reopen an item, and an unknown item is refused', async () => {
  const re = await fetch(base + '/api/v1/cs/open-items/metrc_fields', { method: 'PUT', headers: admin, body: JSON.stringify({ done: false }) });
  assert.strictEqual(re.status, 200);
  const list = await (await fetch(base + '/api/v1/cs/open-items', { headers: admin })).json();
  assert.strictEqual(list.platform.find(i => i.id === 'metrc_fields').done, false);
  assert.strictEqual((await fetch(base + '/api/v1/cs/open-items/nope', { method: 'PUT', headers: admin, body: JSON.stringify({ done: true, note: 'x', source: 'y' }) })).status, 404);
});

test('the open-items list needs a Green Spot login', async () => {
  assert.strictEqual((await fetch(base + '/api/v1/cs/open-items')).status, 401);
});
