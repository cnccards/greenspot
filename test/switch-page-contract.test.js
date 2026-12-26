// The switch page: the side-by-side check names a store, and the ROI estimate starts with example values.
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const assert = require('node:assert');

const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'switch.html'), 'utf8');

test('the side-by-side check sends a store id', () => {
  assert.ok(page.includes("'/api/v1/shadow/report?storeId='"));
});

test('the ROI estimate starts with example values, so the first click works', () => {
  for (const id of ['hours', 'rate', 'reduction', 'errors', 'cost']) {
    assert.ok(new RegExp(`id="${id}"[^>]*value="`).test(page), id + ' has a starting value');
  }
});
