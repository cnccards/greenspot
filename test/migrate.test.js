const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { app } = require('../server');
const { salesFromCsv, shadowReport, roiEstimate } = require('../lib/migrate');

let server, base;
before(() => new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); }));
after(() => new Promise(resolve => server.close(resolve)));

const SALES = [
  'Date,Receipt,SKU,Grams,Total,Tax,Payment',
  '2026-12-01,R1,BLUE-1,3.5,"$40.00",2.40,cash',
  '2026-12-01,R2,GHOST-9,150,"$900.00",54.00,card',
  ',R3,BLUE-1,1,$10,,cash',
].join('\n');

test('a sales file is read with its columns and bad rows are reported', () => {
  const r = salesFromCsv(SALES);
  assert.strictEqual(r.rows.length, 2);
  assert.strictEqual(r.rows[0].total, 40);
  assert.strictEqual(r.problems.length, 1);
  assert.strictEqual(r.problems[0].line, 4);
});

test('a sales file missing required columns says which ones', () => {
  const r = salesFromCsv('Date,Sku\n2026-12-01,BLUE-1');
  assert.match(r.error, /grams, total/);
});

test('the side-by-side check finds unknown products and over-limit sales', () => {
  const { rows } = salesFromCsv(SALES);
  const rep = shadowReport(rows, { products: [{ sku: 'BLUE-1' }], confirmed: { onlinePurchaseLimitGrams: 70 } });
  assert.deepStrictEqual(rep.unknownSkus, ['GHOST-9']);
  assert.strictEqual(rep.overLimit.length, 1);
  assert.strictEqual(rep.taxCheckRun, false);
  assert.strictEqual(rep.totals.sales, 2);
});

test('the tax check flags sales whose tax does not match the confirmed rate', () => {
  const { rows } = salesFromCsv(SALES);
  const rep = shadowReport(rows, { products: [{ sku: 'BLUE-1' }, { sku: 'GHOST-9' }], confirmed: { taxRate: 0.10 } });
  assert.strictEqual(rep.taxCheckRun, true);
  assert.strictEqual(rep.taxMismatchCount, 2); // at 10%, 40 should carry 4.00 (collected 2.40) and 900 should carry 90.00 (collected 54.00)
});

test('the ROI estimate uses only the owner inputs and shows its formula', () => {
  const r = roiEstimate({ hoursPerWeek: 5, hourlyCost: 30, reductionPercent: 50, errorsPerMonth: 4, costPerError: 25 });
  assert.strictEqual(r.annualTimeSavings, 3900);
  assert.strictEqual(r.annualErrorSavings, 1200);
  assert.strictEqual(r.annualTotal, 5100);
  assert.match(r.formula, /52 weeks x 50% reduction/);
});

test('the ROI estimate asks for missing inputs and rejects over 100%', () => {
  assert.match(roiEstimate({ hoursPerWeek: 5 }).error, /hourlyCost/);
  assert.match(roiEstimate({ hoursPerWeek: 5, hourlyCost: 30, reductionPercent: 150 }).error, /100%/);
});

test('staff can import sales history and run the check over the API', async () => {
  const admin = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };
  const imp = await fetch(base + '/api/v1/shadow/sales', { method: 'POST', headers: admin, body: JSON.stringify({ csv: SALES }) });
  assert.strictEqual(imp.status, 200);
  assert.strictEqual((await imp.json()).imported, 2);
  const rep = await fetch(base + '/api/v1/shadow/report', { headers: admin });
  assert.strictEqual(rep.status, 200);
  assert.strictEqual((await rep.json()).totals.sales, 2);
});

test('the ROI endpoint returns the estimate', async () => {
  const r = await fetch(base + '/api/v1/roi', { method: 'POST', headers: { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' }, body: JSON.stringify({ hoursPerWeek: 2, hourlyCost: 20, reductionPercent: 10 }) });
  assert.strictEqual(r.status, 200);
  assert.strictEqual((await r.json()).annualTimeSavings, 208);
});
