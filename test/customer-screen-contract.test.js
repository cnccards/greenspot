// The customer screen shows each line's discount, so it agrees with the register's totals.
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const assert = require('node:assert');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('the register sends each line its discount and rule name', () => {
  assert.ok(read('app.html').includes("discount: (perLine[l.strain] && perLine[l.strain].disc) || 0, rule: (perLine[l.strain] && perLine[l.strain].rule) || ''"));
});

test('the customer screen shows the discount under the item and takes it off the line', () => {
  const cs = read('customer-screen.html');
  assert.ok(cs.includes('const disc = Number(l.discount) || 0;'));
  assert.ok(cs.includes('money(l.qty * l.price - disc)'));
});
