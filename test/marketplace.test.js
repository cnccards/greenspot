const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { validSpecial, menuSpecials, visibleListings, today } = require('../lib/marketplace');

process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const now = new Date('2026-12-23T15:00:00');
const day = today(now);
const lotA = { id: 5, storeId: 1, labResult: 'Pass', quantity: 50, price: 40, strain: 'Gelato' };

test('a special needs a real lot, a sensible amount, and dates that make sense', () => {
  assert.strictEqual(validSpecial({ amountOff: 5, startsOn: day, endsOn: day, title: 'Grower deal' }, lotA), null);
  assert.ok(validSpecial({ amountOff: 50, startsOn: day, endsOn: day, title: 'Too much' }, lotA));
  assert.ok(validSpecial({ amountOff: 5, startsOn: day, endsOn: day, title: 'Grower deal' }, null));
  assert.ok(validSpecial({ amountOff: 5, startsOn: '2026-12-25', endsOn: '2026-12-24', title: 'Backwards' }, lotA));
});

test('only accepted, dated, lab-passed, in-stock specials show on the menu, at the new price', () => {
  const specials = [
    { id: 1, storeId: 1, lotId: 5, growerId: 1, status: 'accepted', startsOn: day, endsOn: day, amountOff: 5, title: 'Grower deal' },
    { id: 2, storeId: 1, lotId: 5, growerId: 1, status: 'proposed', startsOn: day, endsOn: day, amountOff: 5, title: 'Not yet' },
    { id: 3, storeId: 1, lotId: 5, growerId: 1, status: 'accepted', startsOn: '2026-01-01', endsOn: '2026-01-02', amountOff: 5, title: 'Old' },
  ];
  const out = menuSpecials({ specials, storeId: 1, lots: [lotA], growers: [{ id: 1, name: 'Sunny Farm' }], now });
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].now, 35);
  assert.strictEqual(out[0].fundedBy, 'Sunny Farm');
  const failed = menuSpecials({ specials, storeId: 1, lots: [{ ...lotA, labResult: 'Fail' }], growers: [], now });
  assert.strictEqual(failed.length, 0);
});

test('the wholesale board shows only approved growers with units left', () => {
  const growers = [{ id: 1, name: 'Approved', approved: true }, { id: 2, name: 'Waiting', approved: false }];
  const listings = [
    { id: 1, growerId: 1, status: 'active', unitsAvailable: 3, strain: 'A', unitGrams: 3.5, pricePerUnit: 20 },
    { id: 2, growerId: 2, status: 'active', unitsAvailable: 3, strain: 'B', unitGrams: 3.5, pricePerUnit: 20 },
    { id: 3, growerId: 1, status: 'active', unitsAvailable: 0, strain: 'C', unitGrams: 3.5, pricePerUnit: 20 },
  ];
  const out = visibleListings({ listings, growers });
  assert.deepStrictEqual(out.map(l => l.strain), ['A']);
  assert.ok(!('growerId' in out[0]));
});

let server, base;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
after(() => new Promise(resolve => server.close(resolve)));
const h = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };
const call = (m, p, b) => fetch(base + p, { method: m, headers: h, body: b === undefined ? undefined : JSON.stringify(b) }).then(async r => ({ status: r.status, body: await r.json().catch(() => null) }));

test('a grower special runs only after the store accepts it, and shows on that store menu', async () => {
  const liveDay = today(new Date()); // the server checks specials against the real date
  const g = await call('POST', '/api/v1/growers', { name: 'Sunny Farm' });
  assert.strictEqual(g.status, 201);
  const early = await call('POST', '/api/v1/grower-specials', { growerId: g.body.id, storeId: 1, sku: 'X', amountOff: 1, startsOn: liveDay, endsOn: liveDay, title: 'Early deal' });
  assert.strictEqual(early.status, 400, 'unapproved growers cannot post specials');
  assert.strictEqual((await call('PUT', `/api/v1/growers/${g.body.id}/approve`, {})).status, 200);
  const lot = await call('POST', '/api/v1/inventory', { storeId: 1, sku: 'SPL-1', strain: 'Special Gelato', quantity: 50, price: 40, labResult: 'Pass' });
  assert.ok(lot.status < 300);
  const sp = await call('POST', '/api/v1/grower-specials', { growerId: g.body.id, storeId: 1, sku: 'SPL-1', amountOff: 5, startsOn: liveDay, endsOn: liveDay, title: 'Sunny deal' });
  assert.strictEqual(sp.status, 201);
  const before = await (await fetch(base + '/api/v1/public/stores/1/menu')).json();
  assert.ok(!before.specials.some(x => x.id === sp.body.id), 'not shown before accepting');
  assert.strictEqual((await call('PUT', `/api/v1/grower-specials/${sp.body.id}/decision`, { decision: 'accept' })).status, 200);
  const after = await (await fetch(base + '/api/v1/public/stores/1/menu')).json();
  const shown = after.specials.find(x => x.id === sp.body.id);
  assert.ok(shown, 'shown after accepting');
  assert.strictEqual(shown.now, 35);
  assert.strictEqual((await call('PUT', `/api/v1/grower-specials/${sp.body.id}/decision`, { decision: 'decline' })).status, 409);
});

test('a store requests wholesale units, Green Spot confirms, and the units are held', async () => {
  const g = await call('POST', '/api/v1/growers', { name: 'Wholesale Farm' });
  await call('PUT', `/api/v1/growers/${g.body.id}/approve`, {});
  const bad = await call('POST', '/api/v1/wholesale/listings', { growerId: g.body.id, strain: 'Pine', unitGrams: 3.5, pricePerUnit: 20, unitsAvailable: 10, coaUrl: 'http://insecure.example' });
  assert.strictEqual(bad.status, 400, 'lab report link must be https');
  const l = await call('POST', '/api/v1/wholesale/listings', { growerId: g.body.id, strain: 'Pine', unitGrams: 3.5, pricePerUnit: 20, unitsAvailable: 10, coaUrl: 'https://lab.example/report' });
  assert.strictEqual(l.status, 201);
  const board = await call('GET', '/api/v1/wholesale/listings');
  assert.ok(board.body.some(x => x.id === l.body.id));
  const over = await call('POST', '/api/v1/wholesale/requests', { listingId: l.body.id, units: 11, storeId: 1 });
  assert.strictEqual(over.status, 400);
  const req = await call('POST', '/api/v1/wholesale/requests', { listingId: l.body.id, units: 4, storeId: 1 });
  assert.strictEqual(req.status, 201);
  const confirm = await call('PUT', `/api/v1/wholesale/requests/${req.body.id}/decision`, { decision: 'confirm' });
  assert.strictEqual(confirm.status, 200);
  const board2 = await call('GET', '/api/v1/wholesale/listings');
  assert.strictEqual(board2.body.find(x => x.id === l.body.id).unitsAvailable, 6);
  assert.strictEqual((await call('PUT', `/api/v1/wholesale/requests/${req.body.id}/decision`, { decision: 'confirm' })).status, 409);
});

test('a store sees only its own wholesale requests', async () => {
  const other = await call('POST', '/api/v1/stores', { name: 'Other shop', state: 'MI' });
  const mine = await call('GET', '/api/v1/wholesale/requests?storeId=1');
  assert.ok(mine.body.length >= 1);
  const theirs = await call('GET', `/api/v1/wholesale/requests?storeId=${other.body.id}`);
  assert.strictEqual(theirs.body.length, 0);
});
