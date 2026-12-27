const { test, before, after } = require('node:test');
const assert = require('node:assert');

process.env.DEMO_MODE = 'on';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.RESEND_API_KEY = 'would-send-if-allowed';
process.env.EMAIL_FROM = 'demo@example.com';

const { app, initStorage, storageStatus } = require('../server');
const { sendEmail } = require('../lib/mailer');
const { isDemoMode } = require('../lib/demo-mode');

let server, base;
before(() => new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); }));
after(() => new Promise(resolve => server.close(resolve)));

test('demo mode is on when DEMO_MODE is on', () => {
  assert.strictEqual(isDemoMode(), true);
});

test('demo mode never connects to a database, even when one is set', async () => {
  const r = await initStorage('postgres://user:pass@example.invalid/db');
  assert.strictEqual(r.storage, 'memory');
});

test('demo mode sends no email, even with keys set', async () => {
  const r = await sendEmail({ to: 'someone@example.com', subject: 'Test', text: 'Hi' });
  assert.deepStrictEqual(r, { sent: false, demo: true });
});

test('the whole demo site asks for the password, except the login and status pages', async () => {
  const page = await fetch(base + '/app.html', { redirect: 'manual' });
  assert.strictEqual(page.status, 302);
  const api = await fetch(base + '/api/v1/session');
  assert.strictEqual(api.status, 401);
  const status = await fetch(base + '/api/v1/status');
  assert.strictEqual(status.status, 200);
  const login = await fetch(base + '/demo-login.html');
  assert.strictEqual(login.status, 200);
});

test('after the password, pages show the demo banner', async () => {
  const res = await fetch(base + '/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'test-demo-password-not-real' }) });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const page = await fetch(base + '/note.html', { headers: { cookie } });
  const html = await page.text();
  assert.match(html, /id="demoBanner"/);
  assert.match(html, /Sample data only/);
});

test('the demo reports that it is not using a database', () => {
  assert.strictEqual(storageStatus().storage, 'memory');
});

test('the demo runs one whole order from start to finish', async () => {
  const res = await fetch(base + '/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'test-demo-password-not-real' }) });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const run = await fetch(base + '/api/demo/run', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie } });
  const body = await run.json();
  assert.strictEqual(body.ok, true, JSON.stringify(body.steps.filter(s => !s.ok)));
  assert.strictEqual(body.steps.length, 61, "the walkthrough has its full set of steps");
  assert.strictEqual(body.sends, false);
});

test('the landing page offers See it in action and a quick walkthrough', () => {
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, />See it in action</);
  assert.match(html, /id="demoForm"/);
  assert.match(html, /href="\/request-demo\.html">Book a quick walkthrough/);
});
