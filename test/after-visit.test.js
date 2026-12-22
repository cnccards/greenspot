const { test } = require('node:test');
const assert = require('node:assert');
const { afterVisit } = require('../lib/after-visit');

test('a thank you names what they picked up and does not invent a discount', () => {
  const note = afterVisit({ kind: 'thanks', item: 'Gelato', store: 'Downtown' });
  assert.strictEqual(note.subject, 'Thanks for coming by');
  assert.match(note.text, /Gelato/);
  assert.doesNotMatch(note.text, /Next time/);
});

test('a discount and both need the store to write the offer', () => {
  assert.ok(afterVisit({ kind: 'discount', item: 'Gelato' }).error);
  const note = afterVisit({ kind: 'both', line: 'Next eighth is $5 off.', item: 'Gelato' });
  assert.match(note.text, /Thanks for coming by/);
  assert.match(note.text, /\$5 off/);
});

test('their own note can name the item', () => {
  const note = afterVisit({ kind: 'custom', custom: 'ITEM is waiting on special next week.', item: 'Gelato', store: 'Downtown' });
  assert.strictEqual(note.subject, 'A note from Downtown');
  assert.strictEqual(note.text, 'Gelato is waiting on special next week.');
});
