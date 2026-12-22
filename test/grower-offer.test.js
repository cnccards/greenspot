const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.FILE_STORE = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { app } = require('../server');
let server, base, demoCookie = '';
const admin = { 'X-Admin-Token': 'test-admin-token' };
before(async () => {
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  const r = await fetch(base + '/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'test-demo-password-not-real' }) });
  demoCookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => new Promise(resolve => server.close(resolve)));
const json = (method, path, body, headers = {}) => fetch(base + path, {
  method, headers: { 'Content-Type': 'application/json', Cookie: demoCookie, ...headers },
  body: body === undefined ? undefined : JSON.stringify(body),
}).then(async r => ({ status: r.status, body: await r.json() }));

test('a grower lot waits for one tap and stays off the menu', async () => {
  const made = await json('POST', '/api/grower/offers', { grower: 'North Lot', strain: 'Hidden Gelato', quantity: 200, price: 30 });
  assert.strictEqual(made.status, 201);
  const pub = await json('GET', '/api/grower/lots');
  assert.ok(!pub.body.some(l => l.strain === 'Hidden Gelato'));
  const waiting = await json('GET', '/api/v1/grower/offers', undefined, admin);
  assert.ok(waiting.body.some(o => o.id === made.body.id));
  const acc = await json('POST', `/api/v1/grower/offers/${made.body.id}/accept`, { metrcTag: '1A4060300000000000000001' }, admin);
  assert.strictEqual(acc.status, 200);
  assert.strictEqual(acc.body.lot.labResult, 'Pending');
  const pub2 = await json('GET', '/api/grower/lots');
  assert.ok(!pub2.body.some(l => l.strain === 'Hidden Gelato'));
});

test('the after-visit note can be opened without email', async () => {
  const note = await json('GET', '/api/note');
  assert.strictEqual(note.status, 200);
  assert.ok(note.body.subject);
  assert.strictEqual(note.body.sends, false);
});
