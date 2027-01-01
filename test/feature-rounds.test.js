const { test } = require('node:test');
const assert = require('node:assert');
const { buildRounds, loyaltyTier, quoteDelivery, suggestNext } = require('../lib/feature-rounds');

const now = new Date('2026-06-15T18:00:00Z');
const today = '2026-06-15';

test('an empty store clears all 35 checks', () => {
  const rounds = buildRounds({ now, today });
  assert.strictEqual(rounds.length, 35);
  assert.strictEqual(new Set(rounds.map(r => r.id)).size, 35);
  assert.ok(rounds.every(r => r.status === 'clear'));
  assert.ok(rounds.every(r => r.title && r.detail && r.where));
});

test('failed labs, a shared spot, a missing price and a fat delivery need a person', () => {
  const rounds = buildRounds({
    now,
    today,
    lots: [
      { sku: 'A', strain: 'Bad Batch', labResult: 'Fail', quantity: 20, price: 10, category: 'Flower' },
      { sku: 'B', strain: 'No Price', labResult: 'Pass', quantity: 10, price: 0, category: 'Flower', thc: 20 },
      { sku: 'C', strain: 'Gummies', labResult: 'Pass', quantity: 4, price: 12, category: 'Edible' },
    ],
    orders: [
      { spotNumber: 4, status: 'pending', parkingSpot: 4, storeId: 1, createdAt: now.toISOString(), day: today },
      { spotNumber: 5, status: 'pending', parkingSpot: 4, storeId: 1, createdAt: now.toISOString(), day: today },
      { fulfilment: 'delivery', status: 'pending', total: 3200, day: today },
    ],
    stores: [{ id: 1, name: 'Main', state: 'MI', hours: { mon: '9-9' } }],
  });
  const by = Object.fromEntries(rounds.map(r => [r.id, r]));
  assert.strictEqual(by.failed_lab.status, 'act');
  assert.match(by.failed_lab.detail, /Bad Batch/);
  assert.strictEqual(by.spot_clash.status, 'act');
  assert.strictEqual(by.zero_price.status, 'act');
  assert.strictEqual(by.missing_mg.status, 'act');
  assert.strictEqual(by.delivery_value.status, 'act');
  assert.strictEqual(by.waiting_pickups.status, 'look');
});

test('loyalty tiers step at 100 and 500 points', () => {
  assert.strictEqual(loyaltyTier(40).name, 'Member');
  assert.strictEqual(loyaltyTier(40).toNext, 60);
  assert.strictEqual(loyaltyTier(100).name, 'Silver');
  assert.strictEqual(loyaltyTier(500).name, 'Gold');
  assert.strictEqual(loyaltyTier(500).next, null);
});

test('a delivery quote respects the minimum and a free-over line', () => {
  const blocked = quoteDelivery({ subtotal: 20, miles: 3, minimum: 50, baseFee: 5, perMile: 1 });
  assert.strictEqual(blocked.ok, false);
  const paid = quoteDelivery({ subtotal: 60, miles: 4, minimum: 50, baseFee: 3, perMile: 1 });
  assert.strictEqual(paid.ok, true);
  assert.strictEqual(paid.fee, 7);
  assert.strictEqual(paid.total, 67);
  const free = quoteDelivery({ subtotal: 100, miles: 4, baseFee: 3, perMile: 1, freeOver: 80 });
  assert.strictEqual(free.fee, 0);
  assert.strictEqual(quoteDelivery({ miles: -1 }).ok, false);
});

test('the next suggestion skips strains they already bought', () => {
  const lots = [
    { sku: 'OLD', strain: 'Gelato', labResult: 'Pass', quantity: 10, price: 40 },
    { sku: 'NEW', strain: 'Sundae', labResult: 'Pass', quantity: 8, price: 42 },
    { sku: 'HOLD', strain: 'Pending Lot', labResult: 'Pending', quantity: 8, price: 42 },
  ];
  const pick = suggestNext({ pastPurchases: ['Gelato'] }, lots);
  assert.strictEqual(pick.sku, 'NEW');
  assert.strictEqual(suggestNext({ pastPurchases: ['Gelato', 'Sundae'] }, lots).sku, 'OLD');
  assert.strictEqual(suggestNext({}, [{ sku: 'X', strain: 'X', labResult: 'Fail', quantity: 5, price: 10 }]), null);
});
