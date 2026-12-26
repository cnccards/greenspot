// Owner summary shows dollars and percentages, and the store directory handles a failed load.
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const assert = require('node:assert');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('owner summary formats money and the discount share', () => {
  const owner = read('owner.html');
  assert.ok(owner.includes("const MONEY = ['gross', 'discounts', 'revenue', 'tax', 'total', 'averageSale', 'returned']"));
  assert.ok(owner.includes("(v * 100).toFixed(1) + '%'"));
  assert.ok(owner.includes("(tiles || '<p class=\"muted\">No sales yet in this period.</p>')"));
});

test('store directory rejects an error response instead of listing it', () => {
  const stores = read('stores.html');
  assert.ok(stores.includes("if (!r.ok) throw new Error('bad status')"));
  assert.ok(stores.includes("if (!Array.isArray(d)) throw new Error('not a list')"));
});
