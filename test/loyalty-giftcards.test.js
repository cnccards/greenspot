// Loyalty redemption and gift cards at the counter: refusals, balances, and voids giving money and points back.
const crypto = require('crypto');
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_DATA = 'on';
process.env.SALES_RULES_CHECK = 'off';
process.env.FILE_STORE = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { test, before, after } = require('node:test');
const assert = require('node:assert');

let server, base;
before(() => new Promise(resolve => {
  const { app } = require('../server');
  server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); });
}));
after(() => new Promise(resolve => server.close(resolve)));

const admin = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };
const call = async (m, p, b) => {
  const r = await fetch(base + p, { method: m, headers: admin, body: b === undefined ? undefined : JSON.stringify(b) });
  return { status: r.status, body: await r.json() };
};
const ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSMITH\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
const member = async name => (await call('GET', '/api/v1/customers')).body.find(c => c.name === name);
const points = async name => (await member(name)).loyaltyPoints;
const sale = body => call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 3.5 }], idScan: ID, cashTendered: 100, ...body });
const cardBalance = async code => (await call('GET', '/api/v1/gift-cards/' + code)).body.balance;

test('points are used in blocks of 100 and need a member with enough points', async () => {
  const a = await sale({ redeemPoints: 150 });
  assert.strictEqual(a.status, 400);
  const b = await sale({ redeemPoints: 100 });
  assert.strictEqual(b.status, 400, 'no member chosen');
  const m = await member('Morgan');
  const c = await sale({ customerId: m.id, redeemPoints: Math.ceil((m.loyaltyPoints + 1) / 100) * 100 });
  assert.strictEqual(c.status, 409);
  assert.match(c.body.error, /not /);
});

test('a sale with points takes them off the member, earns new ones, and a void gives back both', async () => {
  const m = await member('Morgan');
  const before = m.loyaltyPoints;
  const r = await sale({ customerId: m.id, redeemPoints: 200 });
  assert.strictEqual(r.status, 200, r.body.error);
  assert.strictEqual(r.body.loyaltyPointsRedeemed, 200);
  assert.ok(r.body.discount >= 10, '200 points are worth $10 at 100 points = $5');
  assert.strictEqual(r.body.loyaltyPointsEarned, Math.floor(r.body.total));
  assert.strictEqual(await points('Morgan'), before - 200 + Math.floor(r.body.total));
  const v = await call('POST', `/api/v1/orders/${r.body.id}/void`, { reason: 'Test void for points' });
  assert.strictEqual(v.status, 200, v.body.error);
  assert.strictEqual(await points('Morgan'), before);
});

test('a discount never takes more than the sale is worth', async () => {
  const m = await member('Morgan');
  const r = await sale({ customerId: m.id, redeemPoints: 300 });
  assert.strictEqual(r.status, 200, r.body.error);
  assert.ok(r.body.total >= 0);
  await call('POST', `/api/v1/orders/${r.body.id}/void`, { reason: 'Test void for cap' });
});

test('gift cards: whole-cent amounts from $5 to $500', async () => {
  assert.strictEqual((await call('POST', '/api/v1/gift-cards', { amount: 2 })).status, 400);
  assert.strictEqual((await call('POST', '/api/v1/gift-cards', { amount: 25.555 })).status, 400);
  const ok = await call('POST', '/api/v1/gift-cards', { amount: 25.5 });
  assert.strictEqual(ok.status, 201);
  assert.strictEqual(ok.body.balance, 25.5);
});

test('a gift card pays a whole sale; a void puts the money back; a short card is refused with no stock taken', async () => {
  const card = (await call('POST', '/api/v1/gift-cards', { amount: 25 })).body;
  const sold = await sale({ giftCardCode: card.code });
  assert.strictEqual(sold.status, 200, sold.body.error);
  assert.strictEqual(sold.body.paymentMethod, 'gift_card');
  assert.strictEqual(await cardBalance(card.code), round2(25 - sold.body.total));
  assert.strictEqual((await call('POST', `/api/v1/orders/${sold.body.id}/void`, { reason: 'Test void for card' })).status, 200);
  assert.strictEqual(await cardBalance(card.code), 25);

  const small = (await call('POST', '/api/v1/gift-cards', { amount: 5 })).body;
  const before = (await call('GET', '/api/v1/inventory')).body.find(i => i.sku === 'BD-001').quantity;
  const refused = await sale({ giftCardCode: small.code });
  assert.strictEqual(refused.status, 409);
  const after = (await call('GET', '/api/v1/inventory')).body.find(i => i.sku === 'BD-001').quantity;
  assert.strictEqual(after, before, 'stock must not move when the card is refused');
});

test('an unknown gift card code is refused', async () => {
  const r = await sale({ giftCardCode: 'GC-DOESNOTEXIST' });
  assert.strictEqual(r.status, 400);
});

function round2(n) { return Math.round(n * 100) / 100; }

test('gift cards sold for cash on the day count in the drawer; other stores and days do not', () => {
  const { expectedCash } = require('../lib/cash-close');
  const gifts = [
    { storeId: 1, date: '2026-12-25', amount: 25 },
    { storeId: 1, date: '2026-12-24', amount: 50 },
    { storeId: 2, date: '2026-12-25', amount: 40 },
  ];
  const r = expectedCash([], 1, '2026-12-25', [], 200, gifts);
  assert.strictEqual(r.expected, 225, 'float 200 plus the $25 card sold today at store 1');
  assert.strictEqual(expectedCash([], 1, '2026-12-25', [], 200).expected, 200, 'no gift sales passed means no change');
});

async function shopperToken() {
  // Online accounts open once the store has set its state.
  const set = await call('PUT', '/api/v1/store', { name: 'Test Store', state: 'MI' });
  assert.strictEqual(set.status, 200, 'set state ' + set.status);
  const email = `shopper${Date.now()}${Math.random().toString(36).slice(2, 6)}@example.com`;
  const reg = await fetch(base + '/api/account/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'shopper-pass-1234', name: 'Test Shopper', ageConfirmed: true }) });
  assert.ok(reg.status < 300, 'register ' + reg.status);
  const lg = await (await fetch(base + '/api/account/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'shopper-pass-1234' }) })).json();
  return lg.token;
}

test('a shopper who types gift card codes is cut off after 20 tries in an hour', async () => {
  const tok = await shopperToken();
  const statuses = [];
  for (let i = 0; i < 21; i++) {
    const r = await fetch(base + '/api/account/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ items: [{ sku: 'BD-001', qty: 1 }], fulfilment: 'pickup', pickupType: 'inside', giftCardCode: 'GC-GUESS' + i }) });
    statuses.push(r.status);
  }
  assert.strictEqual(statuses[20], 429, 'the 21st try is refused: ' + statuses.join(','));
  assert.ok(statuses.slice(0, 20).every(s => s !== 429), 'the first 20 tries are not limited');
});

test('a card promised to an open pickup cannot be spent at the counter, and the pickup is then paid by the card', async () => {
  const tok = await shopperToken();
  const card = (await call('POST', '/api/v1/gift-cards', { amount: 25, storeId: 1 })).body;
  const placed = await fetch(base + '/api/account/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ items: [{ sku: 'BD-001', qty: 2 }], fulfilment: 'pickup', pickupType: 'inside', giftCardCode: card.code, storeId: 1 }) });
  const order = await placed.json();
  assert.strictEqual(placed.status, 201, order.error);
  // The counter cannot spend money an open pickup has promised.
  const spend = await call('POST', '/api/v1/checkout', { items: [{ sku: 'BD-001', grams: 7 }], idScan: ID, giftCardCode: card.code, storeId: 1 });
  assert.strictEqual(spend.status, 409, 'the counter cannot spend the card while the pickup has promised it');
  assert.match(spend.body.error, /free/);

  const paid = await call('POST', `/api/v1/orders/${order.id}/fulfil`, { idScan: ID });
  assert.strictEqual(paid.status, 200, paid.body && paid.body.error);
  assert.strictEqual(paid.body.paymentMethod, 'gift_card');
  assert.strictEqual(await cardBalance(card.code), Math.round((25 - paid.body.total) * 100) / 100, 'the pickup took its total off the card');
});

test('staff can hand over a gift card pickup paid another way, and the card keeps its full balance', async () => {
  const tok = await shopperToken();
  const card = (await call('POST', '/api/v1/gift-cards', { amount: 25, storeId: 1 })).body;
  const placed = await fetch(base + '/api/account/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ items: [{ sku: 'BD-001', qty: 2 }], giftCardCode: card.code }) });
  const order = await placed.json();
  assert.strictEqual(placed.status, 201, order.error);
  const other = await call('POST', `/api/v1/orders/${order.id}/fulfil`, { idScan: ID, payWithoutGiftCard: true, paymentMethod: 'cash' });
  assert.strictEqual(other.status, 200, other.body && other.body.error);
  assert.strictEqual(other.body.paymentMethod, 'cash', 'the pickup was paid in cash');
  assert.strictEqual(await cardBalance(card.code), 25, 'the card was not charged');
});
