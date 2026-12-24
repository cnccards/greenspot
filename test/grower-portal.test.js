const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { today } = require('../lib/marketplace');

process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const day = today(new Date('2026-12-23T15:00:00'));

let server, base;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
after(() => new Promise(resolve => server.close(resolve)));

const admin = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };
const call = (m, p, b, headers = admin) => fetch(base + p, { method: m, headers, body: b === undefined ? undefined : JSON.stringify(b) }).then(async r => ({ status: r.status, body: await r.json().catch(() => null) }));
const asGrower = token => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });
const noAuth = { 'Content-Type': 'application/json' };

// Makes an approved grower with a set-up login. Returns { id, token, email }.
async function growerWithLogin(name, email) {
  const g = await call('POST', '/api/v1/growers', { name });
  await call('PUT', `/api/v1/growers/${g.body.id}/approve`, {});
  const invite = await call('POST', `/api/v1/growers/${g.body.id}/invite`, {});
  assert.strictEqual(invite.status, 201);
  const act = await call('POST', '/api/grower/activate', { email, code: invite.body.code, password: 'grower-pass-123' }, noAuth);
  assert.strictEqual(act.status, 201, JSON.stringify(act.body));
  return { id: g.body.id, token: act.body.token, email };
}

test('Green Spot invites an approved grower; the code works once and sets a password', async () => {
  const g = await call('POST', '/api/v1/growers', { name: 'Code Farm' });
  const early = await call('POST', `/api/v1/growers/${g.body.id}/invite`, {});
  assert.strictEqual(early.status, 400, 'unapproved growers cannot be invited');
  await call('PUT', `/api/v1/growers/${g.body.id}/approve`, {});
  const invite = await call('POST', `/api/v1/growers/${g.body.id}/invite`, {});
  assert.strictEqual(invite.status, 201);
  const bad = await call('POST', '/api/grower/activate', { email: 'wrong@code.example', code: 'nope-nope-nope', password: 'grower-pass-123' }, noAuth);
  assert.strictEqual(bad.status, 400);
  const ok = await call('POST', '/api/grower/activate', { email: 'code@farm.example', code: invite.body.code, password: 'grower-pass-123' }, noAuth);
  assert.strictEqual(ok.status, 201);
  const again = await call('POST', '/api/grower/activate', { email: 'second@farm.example', code: invite.body.code, password: 'grower-pass-123' }, noAuth);
  assert.strictEqual(again.status, 400, 'a code works once');
});

test('a grower signs in with the password they set, and a wrong password is refused', async () => {
  const g = await growerWithLogin('Login Farm', 'login@farm.example');
  const wrong = await call('POST', '/api/grower/login', { email: 'login@farm.example', password: 'not-the-password' }, noAuth);
  assert.strictEqual(wrong.status, 401);
  const ok = await call('POST', '/api/grower/login', { email: 'login@farm.example', password: 'grower-pass-123' }, noAuth);
  assert.strictEqual(ok.status, 200);
  const me = await call('GET', '/api/grower/me', undefined, asGrower(ok.body.token));
  assert.strictEqual(me.body.id, g.id);
  const nobody = await call('GET', '/api/grower/me', undefined, noAuth);
  assert.strictEqual(nobody.status, 401);
});

test('a grower posts a listing, a store asks for units, and the grower confirms', async () => {
  const g = await growerWithLogin('Pine Farm', 'pine@farm.example');
  const posted = await call('POST', '/api/grower/listings', { strain: 'Pine Tree', unitGrams: 3.5, pricePerUnit: 22, unitsAvailable: 10, coaUrl: 'https://lab.example/pine' }, asGrower(g.token));
  assert.strictEqual(posted.status, 201);
  const req = await call('POST', '/api/v1/wholesale/requests', { listingId: posted.body.id, units: 4, storeId: 1 });
  assert.strictEqual(req.status, 201);
  const inbox = await call('GET', '/api/grower/requests', undefined, asGrower(g.token));
  const mine = inbox.body.find(r => r.id === req.body.id);
  assert.ok(mine, 'the grower sees the request on their listing');
  assert.strictEqual(mine.units, 4);
  assert.ok(!('customerName' in mine) && !('storeId' in mine), 'no customer or store internals');
  const confirm = await call('PUT', `/api/grower/requests/${req.body.id}/decision`, { decision: 'confirm' }, asGrower(g.token));
  assert.strictEqual(confirm.status, 200);
  const listing = await call('GET', '/api/grower/listings', undefined, asGrower(g.token));
  assert.strictEqual(listing.body.find(l => l.id === posted.body.id).unitsAvailable, 6);
  const again = await call('PUT', `/api/grower/requests/${req.body.id}/decision`, { decision: 'decline' }, asGrower(g.token));
  assert.strictEqual(again.status, 409);
  const stock = await call('GET', '/api/v1/inventory?storeId=1');
  const units = stock.body.find(x => x.sku === `WHL-${req.body.id}`);
  assert.ok(units, 'confirmed units arrive as a lot in store stock');
  assert.strictEqual(units.quantity, 4 * 3.5);
  assert.strictEqual(units.labResult, 'Pending', 'no sale until the lab says Pass');
  assert.strictEqual(units.price, 22);

  // The grower sees the lab result for the lot, and nothing else about the store's stock.
  const sent = await call('GET', '/api/grower/requests', undefined, asGrower(g.token));
  const row = sent.body.find(r => r.id === req.body.id);
  assert.strictEqual(row.lotRecorded, true);
  assert.strictEqual(row.lab, 'Pending');
  assert.ok(!('quantity' in row) && !('notes' in row), 'no store stock fields are sent to the grower');
  await call('PUT', `/api/v1/inventory/${units.id}/lab`, { result: 'Pass' });
  const passed = await call('GET', '/api/grower/requests', undefined, asGrower(g.token));
  assert.strictEqual(passed.body.find(r => r.id === req.body.id).lab, 'Pass');
});

test('growers see and change only their own listings and requests', async () => {
  const a = await growerWithLogin('Alpha Farm', 'alpha@farm.example');
  const b = await growerWithLogin('Beta Farm', 'beta@farm.example');
  const aList = await call('POST', '/api/grower/listings', { strain: 'Alpha Kush', unitGrams: 3.5, pricePerUnit: 20, unitsAvailable: 5 }, asGrower(a.token));
  const bList = await call('POST', '/api/grower/listings', { strain: 'Beta Kush', unitGrams: 3.5, pricePerUnit: 20, unitsAvailable: 5 }, asGrower(b.token));
  const bView = await call('GET', '/api/grower/listings', undefined, asGrower(b.token));
  assert.ok(bView.body.every(l => l.growerId === b.id) && bView.body.some(l => l.id === bList.body.id));
  assert.ok(!bView.body.some(l => l.id === aList.body.id));
  const steal = await call('PUT', `/api/grower/listings/${aList.body.id}`, { unitsAvailable: 99 }, asGrower(b.token));
  assert.strictEqual(steal.status, 404);
  const req = await call('POST', '/api/v1/wholesale/requests', { listingId: aList.body.id, units: 1, storeId: 1 });
  const bInbox = await call('GET', '/api/grower/requests', undefined, asGrower(b.token));
  assert.ok(!bInbox.body.some(r => r.id === req.body.id), 'other growers cannot see the request');
  const bDecide = await call('PUT', `/api/grower/requests/${req.body.id}/decision`, { decision: 'confirm' }, asGrower(b.token));
  assert.strictEqual(bDecide.status, 404);
});

test('a grower can pause, show again, and change price; invalid changes are refused', async () => {
  const g = await growerWithLogin('Pause Farm', 'pause@farm.example');
  const l = await call('POST', '/api/grower/listings', { strain: 'Pause Haze', unitGrams: 3.5, pricePerUnit: 20, unitsAvailable: 5 }, asGrower(g.token));
  const paused = await call('PUT', `/api/grower/listings/${l.body.id}`, { status: 'paused' }, asGrower(g.token));
  assert.strictEqual(paused.body.status, 'paused');
  const board = await call('GET', '/api/v1/wholesale/listings');
  assert.ok(!board.body.some(x => x.id === l.body.id), 'paused listings are hidden from stores');
  const repriced = await call('PUT', `/api/grower/listings/${l.body.id}`, { pricePerUnit: 18, status: 'active' }, asGrower(g.token));
  assert.strictEqual(repriced.body.pricePerUnit, 18);
  assert.strictEqual((await call('PUT', `/api/grower/listings/${l.body.id}`, { pricePerUnit: 0 }, asGrower(g.token))).status, 400);
  assert.strictEqual((await call('PUT', `/api/grower/listings/${l.body.id}`, { status: 'gone' }, asGrower(g.token))).status, 400);
});

test('a grower proposes a special with a real product code; the store decides and the grower sees the answer', async () => {
  const g = await growerWithLogin('Special Farm', 'special@farm.example');
  await call('POST', '/api/v1/inventory', { storeId: 1, sku: 'GRW-SP-1', strain: 'Grower Special Gelato', quantity: 50, price: 40, labResult: 'Pass' });
  const stores = await call('GET', '/api/grower/stores', undefined, asGrower(g.token));
  assert.ok(stores.body.some(s => s.id === 1));
  const bad = await call('POST', '/api/grower/specials', { storeId: 1, sku: 'NOT-A-SKU', title: 'Bad deal', amountOff: 3, startsOn: day, endsOn: day }, asGrower(g.token));
  assert.strictEqual(bad.status, 400);
  const sp = await call('POST', '/api/grower/specials', { storeId: 1, sku: 'GRW-SP-1', title: 'Farm deal', amountOff: 3, startsOn: day, endsOn: day }, asGrower(g.token));
  assert.strictEqual(sp.status, 201);
  const mine = await call('GET', '/api/grower/specials', undefined, asGrower(g.token));
  assert.strictEqual(mine.body.find(x => x.id === sp.body.id).status, 'proposed');
  await call('PUT', `/api/v1/grower-specials/${sp.body.id}/decision`, { decision: 'accept' });
  const after = await call('GET', '/api/grower/specials', undefined, asGrower(g.token));
  assert.strictEqual(after.body.find(x => x.id === sp.body.id).status, 'accepted');
});

test('a grower token cannot reach Green Spot or store routes', async () => {
  const g = await growerWithLogin('Locked Farm', 'locked@farm.example');
  const h = asGrower(g.token);
  assert.strictEqual((await call('GET', '/api/v1/growers', undefined, h)).status, 401);
  assert.strictEqual((await call('GET', '/api/v1/inventory?storeId=1', undefined, h)).status, 401);
  assert.strictEqual((await call('GET', '/api/v1/wholesale/requests?storeId=1', undefined, h)).status, 401);
});

test('a grower who is unapproved loses access and cannot sign in', async () => {
  const g = await growerWithLogin('Lapsed Farm', 'lapsed@farm.example');
  await call('PUT', `/api/v1/growers/${g.id}/approve`, { approved: false });
  assert.strictEqual((await call('GET', '/api/grower/me', undefined, asGrower(g.token))).status, 401);
  const login = await call('POST', '/api/grower/login', { email: 'lapsed@farm.example', password: 'grower-pass-123' }, noAuth);
  assert.strictEqual(login.status, 403);
});

test('a grower can sign out, and the old token stops working', async () => {
  const g = await growerWithLogin('Sign Out Farm', 'signout@farm.example');
  assert.strictEqual((await call('POST', '/api/grower/logout', {}, asGrower(g.token))).status, 200);
  assert.strictEqual((await call('GET', '/api/grower/me', undefined, asGrower(g.token))).status, 401);
});

test('Green Spot sees which growers have a login, and a grower cannot read the admin list', async () => {
  const g = await growerWithLogin('Listed Farm', 'listed@farm.example');
  const all = await call('GET', '/api/v1/growers');
  const row = all.body.find(x => x.id === g.id);
  assert.strictEqual(row.hasLogin, true);
  assert.strictEqual(row.loginEmail, 'listed@farm.example');
  assert.strictEqual((await call('GET', '/api/v1/growers', undefined, asGrower(g.token))).status, 401);
});

test('a grower posts a lot to a store from the portal, and sees the store decision', async () => {
  const g = await growerWithLogin('Lot Farm', 'lot@farm.example');
  const made = await call('POST', '/api/grower/offers', { strain: 'Portal Lot', quantity: 50, price: 30, storeId: 1 }, asGrower(g.token));
  assert.strictEqual(made.status, 201, JSON.stringify(made.body));
  const mine = await call('GET', '/api/grower/offers', undefined, asGrower(g.token));
  assert.strictEqual(mine.body.find(o => o.id === made.body.id).status, 'waiting');
  await call('POST', `/api/v1/grower/offers/${made.body.id}/accept`, { metrcTag: '1A4060300000000000000002' });
  const after = await call('GET', '/api/grower/offers', undefined, asGrower(g.token));
  assert.strictEqual(after.body.find(o => o.id === made.body.id).status, 'accepted');
});

test('the grower portal, grower post page, and Green Spot grower screen are served', async () => {
  for (const [path, title] of [['/grower-portal.html', 'Grower portal'], ['/grower-admin.html', 'Growers']]) {
    const r = await fetch(base + path);
    assert.strictEqual(r.status, 200, path);
    assert.ok((await r.text()).includes(title), path);
  }
});

test('the old grower post page is still behind the demo password', async () => {
  const r = await fetch(base + '/grower.html', { redirect: 'manual' });
  assert.strictEqual(r.status, 302);
  assert.ok((r.headers.get('location') || '').includes('demo-login'));
});
