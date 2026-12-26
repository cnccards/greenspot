// Regression checks for bugs found by malformed-request probing (no server errors on bad input).
const crypto = require('crypto');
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
const admin = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };
const call = async (m, p, b, headers = admin) => {
  const r = await fetch(base + p, { method: m, headers, body: b === undefined ? undefined : JSON.stringify(b) });
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch (e) { body = null; }
  return { status: r.status, text, body };
};

test('summary emails: an empty or odd body never causes a server error', async () => {
  for (const b of [undefined, {}, { emails: 'x' }, [1, 2], { emails: [{}] }]) {
    const r = await call('PUT', '/api/v1/summary-recipients', b);
    assert.ok(r.status < 500, `body ${JSON.stringify(b)} gave ${r.status}`);
  }
});

test('CSV exports: negative numbers stay numbers, and text that starts like a formula is neutralised', () => {
  const { toCsv } = require('../lib/reports');
  const out = toCsv({ columns: [{ key: 'a', label: 'Amount' }, { key: 'b', label: 'Note' }], rows: [{ a: -3.55, b: '=1+1' }, { a: 12, b: '\t=cmd' }, { a: 0, b: '-x' }] });
  assert.strictEqual(out, 'Amount,Note\r\n-3.55,\'=1+1\r\n12,\'\t=cmd\r\n0,\'-x\r\n');
});
