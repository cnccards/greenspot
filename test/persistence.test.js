// Restart test against a real Postgres database.
// Runs only when TEST_DATABASE_URL is set, e.g.
//   TEST_DATABASE_URL=postgres://user:pass@127.0.0.1:5432/greenspot_test npm run test:db
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { execFileSync } = require('child_process');

const DB = process.env.TEST_DATABASE_URL;
// The test overwrites the saved state in the database it is given, so refuse any database
// whose name does not say it is for testing. This keeps it away from real data.
if (DB && !/\/[^/?]*test[^/?]*(\?|$)/i.test(DB)) {
  throw new Error('TEST_DATABASE_URL must point at a database whose name contains "test"');
}
const serverPath = JSON.stringify(path.join(__dirname, '..', 'server.js'));
const TOKEN = 'persist-test-token';

// Runs a body of code in a fresh Node process, as a server that starts up, works, and shuts down.
// The body must leave a JSON-serialisable value in `result`. It is printed as the last line.
function runServer(body) {
  const script = `
    const s = require(${serverPath});
    (async () => {
      let result = null;
      await s.initStorage();
      const srv = s.app.listen(0);
      const base = 'http://127.0.0.1:' + srv.address().port;
      const admin = { 'Content-Type': 'application/json', 'X-Admin-Token': process.env.ADMIN_TOKEN };
      const call = async (method, p, b, h = admin) => {
        const r = await fetch(base + p, { method, headers: h, body: b === undefined ? undefined : JSON.stringify(b) });
        return { status: r.status, body: await r.json().catch(() => null) };
      };
      ${body}
      await s.flushSaves();
      await new Promise(r => srv.close(r));
      await s.closeStorage();
      console.log(JSON.stringify(result));
    })().catch(e => { console.error(e); process.exit(1); });
  `;
  const out = execFileSync(process.execPath, ['-e', script], {
    env: { ...process.env, DATABASE_URL: DB, DEMO_DATA: 'off', ADMIN_TOKEN: TOKEN },
    encoding: 'utf8',
  });
  return JSON.parse(out.trim().split('\n').pop());
}

test('data written by one server run is there after a restart', { skip: !DB && 'set TEST_DATABASE_URL' }, () => {
  const strain = 'Persist Test ' + Date.now();

  const before = runServer(`
    await call('POST', '/api/grower/lots', { strain: ${JSON.stringify(strain)}, quantity: 500, price: 14 });
    const spot = await call('POST', '/api/orders', {}, { 'Content-Type': 'application/json' });
    result = { spot: spot.body.spotNumber };
  `);

  const after = runServer(`
    const inv = await call('GET', '/api/v1/inventory');
    const found = inv.body.find(i => i.strain === ${JSON.stringify(strain)});
    const spot = await call('POST', '/api/orders', {}, { 'Content-Type': 'application/json' });
    const health = await call('GET', '/api/v1/health', undefined, {});
    result = { strainFound: !!found, quantity: found && found.quantity, nextSpot: spot.body.spotNumber, storage: health.body.storage };
  `);

  assert.strictEqual(after.strainFound, true, 'the lot should still exist after restart');
  assert.strictEqual(after.quantity, 500);
  assert.strictEqual(after.storage, 'postgres');
  assert.ok(after.nextSpot > before.spot, 'spot numbers should keep counting, not restart at 1');
});

test('a refused request is not saved', { skip: !DB && 'set TEST_DATABASE_URL' }, () => {
  const strain = 'Refused Test ' + Date.now();
  runServer(`
    const r = await call('POST', '/api/grower/lots', { strain: ${JSON.stringify(strain)} }, { 'Content-Type': 'application/json' });
    result = { status: r.status };
  `);
  const check = runServer(`
    const inv = await call('GET', '/api/v1/inventory');
    result = { found: inv.body.some(i => i.strain === ${JSON.stringify(strain)}) };
  `);
  assert.strictEqual(check.found, false, 'a request without the admin token must not change saved data');
});

test('customer accounts survive a restart and can still sign in', { skip: !DB && 'set TEST_DATABASE_URL' }, () => {
  const email = `restart-${Date.now()}@example.com`;
  const password = 'restart-password-1';
  runServer(`
    await call('PUT', '/api/v1/store', { name: 'Restart Store', state: 'NY' });
    await call('POST', '/api/account/register', { name: 'Restart Tester', email: ${JSON.stringify(email)}, password: ${JSON.stringify(password)}, ageConfirmed: true }, { 'Content-Type': 'application/json' });
    result = {};
  `);
  const after = runServer(`
    const login = await call('POST', '/api/account/login', { email: ${JSON.stringify(email)}, password: ${JSON.stringify(password)} }, { 'Content-Type': 'application/json' });
    const me = login.body && login.body.token
      ? await call('GET', '/api/account/me', undefined, { Authorization: 'Bearer ' + login.body.token })
      : { status: 0, body: null };
    result = { loginStatus: login.status, meStatus: me.status, name: me.body && me.body.name };
  `);
  assert.strictEqual(after.loginStatus, 200, 'the account should sign in after a restart');
  assert.strictEqual(after.meStatus, 200);
  assert.strictEqual(after.name, 'Restart Tester');
});

test('the store profile and its state survive a restart', { skip: !DB && 'set TEST_DATABASE_URL' }, () => {
  runServer(`
    await call('PUT', '/api/v1/store', { name: 'Persisted Store', state: 'FL' });
    result = {};
  `);
  const after = runServer(`
    const r = await call('GET', '/api/v1/store');
    result = { name: r.body.profile.name, state: r.body.profile.state, verified: r.body.rules.verified };
  `);
  assert.strictEqual(after.state, 'FL');
  assert.strictEqual(after.name, 'Persisted Store');
  assert.strictEqual(after.verified, false);
});

test('staff logins and stores survive a restart', { skip: !DB && 'set TEST_DATABASE_URL' }, () => {
  const email = `staff-${Date.now()}@example.com`;
  runServer(`
    await call('POST', '/api/v1/staff', { name: 'Saved Staff', email: ${JSON.stringify(email)}, password: 'staff-password-1', role: 'manager' });
    await call('POST', '/api/v1/stores', { name: 'Saved Second Store', state: 'CA' });
    result = {};
  `);
  const after = runServer(`
    const login = await call('POST', '/api/v1/session/login', { email: ${JSON.stringify(email)}, password: 'staff-password-1' }, { 'Content-Type': 'application/json' });
    const stores = await call('GET', '/api/v1/stores', undefined, { 'X-Admin-Token': process.env.ADMIN_TOKEN });
    result = { loginStatus: login.status, role: login.body && login.body.staff && login.body.staff.role,
      storeNames: (stores.body || []).map(x => x.name) };
  `);
  assert.strictEqual(after.loginStatus, 200);
  assert.strictEqual(after.role, 'manager');
  assert.ok(after.storeNames.includes('Saved Second Store'));
});
