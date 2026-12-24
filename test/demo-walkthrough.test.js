// The demo walkthrough runs the product's main stories against sample data, in demo mode only. Every step must pass.
const crypto = require('crypto');
process.env.DEMO_MODE = 'on';
process.env.DEMO_DATA = 'on';
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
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

test('the demo walkthrough runs every story and each step passes', async () => {
  // Sign in to the demo the way the demo login page does, then run the walkthrough with that session.
  const login = await fetch(base + '/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'test-demo-password-not-real' }) });
  assert.strictEqual(login.status, 200, 'demo sign-in works');
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  const r = await fetch(base + '/api/demo/run', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie } });
  const body = await r.json();
  const failedSteps = (body.steps || []).filter(s => !s.ok);
  assert.deepStrictEqual(failedSteps, [], 'no step failed: ' + JSON.stringify(failedSteps));
  assert.strictEqual(body.ok, true);
  const names = body.steps.map(s => s.name);
  for (const want of ['Staff mark the order ready', 'Staff take the planned split at pickup', 'Staff record the card refund', 'Staff cancel an order they cannot fill', 'The owner report nets out returns']) {
    assert.ok(names.includes(want), 'walkthrough includes: ' + want);
  }
  assert.strictEqual(body.sends, false, 'the walkthrough never sends real email or state reports');
});
