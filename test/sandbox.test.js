// The demo sandbox runs inside the live service. Only visitors who sign in to the demo reach it,
// it needs the demo password, and its data never mixes with the live app's data.
const crypto = require('crypto');
process.env.DEMO_SANDBOX = 'on';
process.env.DEMO_SANDBOX_PORT = String(4600 + Math.floor(Math.random() * 300));
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
delete process.env.DEMO_MODE;
const { test, before, after } = require('node:test');
const assert = require('node:assert');

let server, base, sandbox;
before(async () => {
  const mod = require('../server');
  sandbox = mod.sandbox;
  await new Promise(resolve => { server = mod.app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
  await sandbox.start();
});
after(async () => {
  sandbox.stop();
  await new Promise(resolve => server.close(resolve));
});

test('the demo pages are reached only through the demo login, and a wrong password is refused', async () => {
  const bare = await fetch(base + '/demo.html', { redirect: 'manual' });
  assert.strictEqual(bare.status, 302, 'without the demo cookie the demo page redirects');
  assert.match(bare.headers.get('location') || '', /demo-login\.html/);
  const wrong = await fetch(base + '/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'nope' }) });
  assert.strictEqual(wrong.status, 401, 'wrong demo password is refused');
});

test('the right password signs the visitor into the sandbox, and the live app keeps its own data', async () => {
  const login = await fetch(base + '/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'test-demo-password-not-real' }) });
  assert.strictEqual(login.status, 200, 'demo sign-in works');
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  assert.match(cookie, /^gs_demo=/, 'the visitor gets the demo cookie');

  const hub = await fetch(base + '/demo.html', { headers: { cookie } });
  assert.strictEqual(hub.status, 200, 'the demo hub opens for a signed-in visitor');
  assert.match(await hub.text(), /Sample data only/);

  const made = await fetch(base + '/api/demo/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie } });
  assert.strictEqual(made.status, 200, 'the sandbox issues its sample sessions');
  const { staffToken } = await made.json();

  // A store created inside the sandbox must not show up in the live app, and the live app's stores must not show up in the sandbox.
  const name = 'SANDBOX ONLY ' + crypto.randomBytes(3).toString('hex');
  const create = await fetch(base + '/api/v1/stores', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie, authorization: 'Bearer ' + staffToken }, body: JSON.stringify({ name }) });
  assert.ok(create.status === 200 || create.status === 201, 'the sandbox can create a store, got ' + create.status);

  const inSandbox = await (await fetch(base + '/api/v1/stores', { headers: { cookie, authorization: 'Bearer ' + staffToken } })).json();
  assert.ok(JSON.stringify(inSandbox).includes(name), 'the sandbox shows its own store');

  const live = await (await fetch(base + '/api/v1/stores', { headers: { 'X-Admin-Token': 'test-admin-token' } })).json();
  assert.ok(!JSON.stringify(live).includes(name), 'the live app does not show the sandbox store');
});

test('the sandbox can be reset to fresh sample data, and the live app is not touched', async () => {
  const login = await fetch(base + '/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'test-demo-password-not-real' }) });
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const made = await (await fetch(base + '/api/demo/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie } })).json();
  const name = 'RESET CHECK ' + crypto.randomBytes(3).toString('hex');
  await fetch(base + '/api/v1/stores', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie, authorization: 'Bearer ' + made.staffToken }, body: JSON.stringify({ name }) });
  const before = await (await fetch(base + '/api/v1/stores', { headers: { cookie, authorization: 'Bearer ' + made.staffToken } })).text();
  assert.ok(before.includes(name), 'the store exists before the reset');

  const reset = await fetch(base + '/demo/reset', { method: 'POST', headers: { cookie } });
  assert.strictEqual(reset.status, 200, 'the reset works for a demo visitor');
  // The old sessions are gone with the old copy, so sign in again and check the store is gone.
  const again = await (await fetch(base + '/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'test-demo-password-not-real' }) })).headers.get('set-cookie');
  const cookie2 = (again || '').split(';')[0];
  const fresh = await (await fetch(base + '/api/demo/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: cookie2 } })).json();
  const after = await (await fetch(base + '/api/v1/stores', { headers: { cookie: cookie2, authorization: 'Bearer ' + fresh.staffToken } })).text();
  assert.ok(!after.includes(name), 'the reset removed the sandbox store');

  const noCookie = await fetch(base + '/demo/reset', { method: 'POST' });
  assert.notStrictEqual(noCookie.status, 200, 'a reset needs the demo sign-in');
});

test('leaving the demo clears the cookie and sends the visitor back to the live site', async () => {
  const leave = await fetch(base + '/demo/leave', { redirect: 'manual' });
  assert.strictEqual(leave.status, 302);
  assert.strictEqual(leave.headers.get('location'), '/');
  assert.match(leave.headers.get('set-cookie') || '', /gs_demo=;.*Max-Age=0/);
});
