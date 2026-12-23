const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { salesFromCsv } = require('../lib/migrate');
const { checkDailySales, dayKey } = require('../lib/shadow-check');

process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const csv = [
  'date,receipt,sku,grams,total,tax,id checked,medical',
  '2026-12-22,R1,G-1,3.5,40,6.64,yes,no',
  '2026-12-22,R2,X-9,3.5,35,5.8,no,no',
  '12/23/2026,R3,H-1,3.5,30,5,yes,yes',
  '12/23/2026,R4,G-1,3.5,40,6.64,yes,no',
].join('\n');
const lots = [{ sku: 'G-1', labResult: 'Pass' }, { sku: 'H-1', labResult: 'Fail' }];

test('each day is checked against our rules, and days are grouped', () => {
  const { rows } = salesFromCsv(csv);
  const out = checkDailySales(rows, { lots });
  assert.deepStrictEqual(out.days.map(d => d.day), ['2026-12-23', '2026-12-22']);
  const dec22 = out.days.find(d => d.day === '2026-12-22');
  assert.strictEqual(dec22.totals.sales, 2);
  assert.strictEqual(dec22.wouldBlock, 2);
  assert.ok(dec22.items.some(i => i.reason.includes('not in our stock list')));
  assert.ok(dec22.items.some(i => i.reason.includes('No ID check')));
  const dec23 = out.days.find(d => d.day === '2026-12-23');
  assert.ok(dec23.items.some(i => i.reason.includes('Lot is Fail')));
  assert.strictEqual(dec23.needsReview, 1, 'medical sale goes to review');
});

test('dates in both common formats are read, and an unreadable date is flagged', () => {
  assert.strictEqual(dayKey('12/23/2026'), '2026-12-23');
  assert.strictEqual(dayKey('2026-12-23'), '2026-12-23');
  assert.strictEqual(dayKey('someday'), null);
});

test('a file without the optional ID column does not block sales, and says so', () => {
  const plain = 'date,sku,grams,total\n2026-12-22,G-1,3.5,40';
  const out = checkDailySales(salesFromCsv(plain).rows, { lots });
  assert.strictEqual(out.days[0].wouldBlock, 0);
  assert.ok(out.note.includes('ID scans are checked only'));
});

let server, base;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
after(() => new Promise(resolve => server.close(resolve)));
const h = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };

test('the daily check needs a login, and saves each day for the store', async () => {
  const anon = await fetch(base + '/api/v1/shadow/daily', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv }) });
  assert.strictEqual(anon.status, 401);
  const up = await fetch(base + '/api/v1/shadow/daily', { method: 'POST', headers: h, body: JSON.stringify({ csv }) });
  assert.strictEqual(up.status, 200);
  const body = await up.json();
  assert.strictEqual(body.days.length, 2);
  assert.ok(!('items' in body.days[0]));
  const list = await (await fetch(base + '/api/v1/shadow/daily', { headers: h })).json();
  assert.ok(list.some(x => x.day === '2026-12-22' && x.items.length > 0));
  const bad = await fetch(base + '/api/v1/shadow/daily', { method: 'POST', headers: h, body: JSON.stringify({ csv: 'nope' }) });
  assert.strictEqual(bad.status, 400);
});
