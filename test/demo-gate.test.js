const { test, before, after } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { createDemoGate } = require('../lib/demo-gate');

const PASSWORD = 'test-demo-password-not-real';
let server, base;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use(createDemoGate(PASSWORD).middleware);
  app.get('/note.html', (req, res) => res.send('NOTE PAGE'));
  app.get('/api/note', (req, res) => res.json({ ok: true }));
  app.get('/index.html', (req, res) => res.send('PUBLIC PAGE'));
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
after(() => server.close());

const login = (password) => fetch(base + '/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });

test('a gated page redirects to the login page without the password', async () => {
  const res = await fetch(base + '/note.html', { redirect: 'manual' });
  assert.strictEqual(res.status, 302);
  assert.match(res.headers.get('location'), /^\/demo-login\.html\?next=/);
});

test('a gated API returns 401 without the password', async () => {
  const res = await fetch(base + '/api/note');
  assert.strictEqual(res.status, 401);
});

test('a wrong password is refused', async () => {
  const res = await login('not-the-password');
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.headers.get('set-cookie'), null);
});

test('the right password opens the gated pages and APIs', async () => {
  const res = await login(PASSWORD);
  assert.strictEqual(res.status, 200);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /^gs_demo=[a-f0-9]{64}$/);
  const page = await fetch(base + '/note.html', { headers: { cookie } });
  assert.strictEqual(await page.text(), 'NOTE PAGE');
  const api = await fetch(base + '/api/note', { headers: { cookie } });
  assert.strictEqual(api.status, 200);
});

test('pages that are not gated stay open', async () => {
  const res = await fetch(base + '/index.html');
  assert.strictEqual(await res.text(), 'PUBLIC PAGE');
});

test('a made-up cookie does not open the gate', async () => {
  const res = await fetch(base + '/note.html', { headers: { cookie: 'gs_demo=' + 'a'.repeat(64) }, redirect: 'manual' });
  assert.strictEqual(res.status, 302);
});

test('if no password is set, nobody gets in', async () => {
  const app = express();
  app.use(express.json());
  app.use(createDemoGate(undefined).middleware);
  app.get('/note.html', (req, res) => res.send('NOTE PAGE'));
  const s = await new Promise(resolve => { const srv = app.listen(0, () => resolve(srv)); });
  const b = `http://127.0.0.1:${s.address().port}`;
  const res = await fetch(b + '/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: '' }) });
  assert.strictEqual(res.status, 401);
  const page = await fetch(b + '/note.html', { redirect: 'manual' });
  assert.strictEqual(page.status, 302);
  s.close();
});
