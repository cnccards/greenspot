const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { app } = require('../server');
const { validDriver, openRuns, deliveryLog } = require('../lib/delivery');
const { createUptime } = require('../lib/uptime');

let server, base;
before(() => new Promise(resolve => {
  server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); });
}));
after(() => new Promise(resolve => server.close(resolve)));

const admin = { 'X-Admin-Token': 'test-admin-token' };

const runs = [
  { id: 1, spotNumber: 101, storeId: 1, fulfilment: 'delivery', status: 'out_for_delivery', driver: 'Dana R', driverEmployeeId: 'EMP-42', dispatchedAt: '2026-12-21T15:00:00.000Z', deliveryAddress: { line1: '12 Main St', city: 'Detroit', zip: '48201' } },
  { id: 2, spotNumber: 102, storeId: 1, fulfilment: 'delivery', status: 'completed', driver: 'Dana R', dispatchedAt: '2026-12-21T15:10:00.000Z', completedAt: '2026-12-21T15:30:00.000Z', idCheck: { ok: true }, deliveryAddress: { line1: '9 Oak', city: 'Detroit', zip: '48202' } },
  { id: 3, spotNumber: 103, storeId: 1, fulfilment: 'delivery', status: 'completed', driver: 'Sam T', dispatchedAt: '2026-12-21T16:00:00.000Z', completedAt: '2026-12-21T16:50:00.000Z', idCheck: { ok: true } },
  { id: 4, spotNumber: 104, storeId: 1, fulfilment: 'pickup', status: 'completed', completedAt: '2026-12-21T16:00:00.000Z' },
  { id: 5, spotNumber: 105, storeId: 2, fulfilment: 'delivery', status: 'out_for_delivery', driver: 'Lee', dispatchedAt: '2026-12-21T15:00:00.000Z' },
];

test('a driver name and employee ID are both required', () => {
  const ok = validDriver('  Dana   R ', ' emp-42 ');
  assert.strictEqual(ok.driver, 'Dana R');
  assert.strictEqual(ok.employeeId, 'EMP-42');
  assert.ok(validDriver('', 'EMP42').error);
  assert.ok(validDriver('A', 'EMP42').error);
  assert.ok(validDriver('x'.repeat(61), 'EMP42').error);
  assert.ok(validDriver('Dana R', '').error, 'an employee ID is required');
  assert.ok(validDriver('Dana R', 'EMP 42!').error, 'letters and numbers only');
});

test('open runs show only this store\'s deliveries that are out now', () => {
  const rows = openRuns(runs, 1);
  assert.deepStrictEqual(rows.map(r => r.spotNumber), [101]);
  assert.strictEqual(rows[0].employeeId, 'EMP-42');
  assert.strictEqual(rows[0].address, '12 Main St, Detroit, 48201');
});

test('the day log counts runs, times, and ID checks for one store', () => {
  const log = deliveryLog(runs, 1, '2026-12-21');
  assert.strictEqual(log.rows.length, 3);
  assert.deepStrictEqual(log.summary, { runs: 3, handedOver: 2, stillOut: 1, averageMinutes: 35, idChecked: 2 });
  const done = log.rows.find(r => r.spotNumber === 102);
  assert.strictEqual(done.minutes, 20);
});

test('pickup orders never appear in the delivery log', () => {
  assert.ok(!deliveryLog(runs, 1, '2026-12-21').rows.some(r => r.spotNumber === 104));
});

test('the uptime counter counts requests and server errors since start', () => {
  let t = 0;
  const u = createUptime(() => t);
  u.record(200); u.record(200); u.record(500);
  t = 90000;
  const s = u.snapshot({ storage: 'memory' });
  assert.strictEqual(s.uptimeSeconds, 90);
  assert.strictEqual(s.requestsSinceStart, 3);
  assert.strictEqual(s.serverErrorsSinceStart, 1);
  assert.strictEqual(s.status, 'degraded');
  assert.match(s.note, /resets/);
});

test('the public status page answers without signing in', async () => {
  const r = await fetch(base + '/api/v1/status');
  assert.strictEqual(r.status, 200);
  const body = await r.json();
  assert.strictEqual(body.status, 'ok');
  assert.ok(body.startedAt);
});

test('the old fake delivery routes are gone and the live one needs a login', async () => {
  const post = await fetch(base + '/api/v1/delivery', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.notStrictEqual(post.status, 200);
  const get = await fetch(base + '/api/v1/delivery');
  assert.strictEqual(get.status, 401);
  const admin200 = await fetch(base + '/api/v1/delivery', { headers: admin });
  assert.strictEqual(admin200.status, 200);
  assert.ok(!JSON.stringify(await admin200.json()).includes('DEMO-MANIFEST'));
});

const { overValueCap, vehicleCheckProblem } = require('../lib/delivery');
const { checkAdultTaxRate } = require('../lib/jurisdictions');
test('Michigan delivery over $3,000 cannot leave the store; other states and smaller orders can', () => {
  assert.ok(overValueCap('MI', [{ price: 2000 }, { price: 1500 }]).error);
  assert.strictEqual(overValueCap('MI', [{ price: 2000 }, { price: 999.99 }]), null);
  assert.strictEqual(overValueCap('NY', [{ price: 9000 }]), null);
});

test('Michigan delivery needs the vehicle check; other states do not', () => {
  assert.ok(vehicleCheckProblem('MI', {}));
  assert.strictEqual(vehicleCheckProblem('MI', { vehicleChecked: true }), null);
  assert.strictEqual(vehicleCheckProblem('NY', {}), null);
});

test('Michigan adult-use tax must be the combined 16.6%, not 16%', () => {
  assert.match(checkAdultTaxRate('MI', 0.16), /16\.6%/);
  assert.strictEqual(checkAdultTaxRate('MI', 0.166), null);
  assert.strictEqual(checkAdultTaxRate('NY', 0.13), null);
});
