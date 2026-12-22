const { test } = require('node:test');
const assert = require('node:assert');
const { advise, noteFor, staffReport } = require('../lib/ai');

test('advice comes from who bought the lot, not a fixed strain', () => {
  const inventory = [
    { strain: 'Gelato', quantity: 400, notes: '', labResult: 'Pass' },
    { strain: 'Sour Diesel', quantity: 40, notes: '', labResult: 'Pass' },
  ];
  const customers = [
    { name: 'Maya Chen', pastPurchases: ['Gelato'] },
    { name: 'Sam Okonkwo', pastPurchases: ['Gelato'] },
  ];
  const result = advise({ inventory, customers });
  assert.strictEqual(result.native, true);
  assert.strictEqual(result.provider, 'built-in');
  assert.strictEqual(result.next.strain, 'Gelato');
  assert.strictEqual(result.next.buyers, 2);
  assert.match(result.loyaltyOpportunity, /Gelato/);
  assert.ok(result.inventoryAlerts.some((line) => line.includes('Sour Diesel')));
});

test('the pickup note only mentions a special they already bought', () => {
  const inventory = [
    { strain: 'Gelato', notes: 'special', labResult: 'Pass' },
    { strain: 'Blue Dream', notes: '', labResult: 'Pass' },
  ];
  assert.match(noteFor({ name: 'Maya Chen', pastPurchases: ['Gelato'] }, inventory), /Maya, Gelato is on special/);
  assert.strictEqual(noteFor({ name: 'Priya Shah', pastPurchases: ['Blue Dream'] }, inventory), null);
});

test('staff report counts who offered the special and who closed it', () => {
  const rows = staffReport([
    { staff: 'Avery Lane', action: 'offered' },
    { staff: 'Avery Lane', action: 'taken' },
    { staff: 'Chris Patel', action: 'taken' },
  ]);
  const avery = rows.find((row) => row.staff === 'Avery Lane');
  assert.strictEqual(avery.offered, 1);
  assert.strictEqual(avery.taken, 1);
});
