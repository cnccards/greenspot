const crypto = require('crypto');
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { test, before, after } = require('node:test');
const assert = require('node:assert');

let server, base, owner;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  const setup = await call('POST', '/api/v1/setup', {
    setupCode: 'test-admin-token', companyName: 'Trail Co', storeName: 'Trail Shop', state: 'MI',
    ownerName: 'Rae Owner', email: 'rae@trail.example', password: 'trail-owner-pass-1',
  }, { 'Content-Type': 'application/json' });
  assert.strictEqual(setup.status, 201, setup.text);
  owner = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + setup.body.token };
});
after(() => new Promise(resolve => server.close(resolve)));

const call = async (m, p, b, headers = owner) => {
  const r = await fetch(base + p, { method: m, headers, body: b === undefined ? undefined : JSON.stringify(b) });
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch (e) { body = null; }
  return { status: r.status, text, body };
};
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

test('a week of their register becomes a brief, and a second start does not wipe it by accident', async () => {
  const empty = await call('GET', '/api/v1/shadow/trail/brief');
  assert.strictEqual(empty.status, 404);
  const started = await call('PUT', '/api/v1/shadow/trail', { days: 7 });
  assert.strictEqual(started.status, 201, started.text);
  const again = await call('PUT', '/api/v1/shadow/trail', { days: 14 });
  assert.strictEqual(again.status, 409, again.text);
  const start = started.body.trail.startedOn;
  const csv = 'date,sku,grams,total,ID checked\n' + [0, 1, 2, 3, 4].map(n => `${addDays(start, n)},OLD-1,3.5,40,no`).join('\n');
  const up = await call('POST', '/api/v1/shadow/daily', { csv });
  assert.strictEqual(up.status, 200, up.text);
  const brief = await call('GET', '/api/v1/shadow/trail/brief');
  assert.strictEqual(brief.status, 200, brief.text);
  assert.strictEqual(brief.body.status, 'ready');
  assert.ok(brief.body.helps.some(h => h.id === 'id'));
  assert.match(brief.body.text, /does not estimate fines/);
  assert.match(brief.body.text, /Nothing on their register was changed/);
});
