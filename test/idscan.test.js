const { test } = require('node:test');
const assert = require('node:assert');
const { parseId, parseAamvaDate } = require('../lib/idscan');

const card = (dob, expires = '12312099') => `@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSMITH\nDACJANE\nDBB${dob}\nDBA${expires}\nDAJNY\n`;
const now = new Date('2026-12-19T12:00:00Z');

test('a scanned licence gives the age, state and expiry, without the name or full date of birth', () => {
  const r = parseId(card('04011990'), now);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.age, 36);
  assert.strictEqual(r.state, 'NY');
  assert.strictEqual(r.licenseLast4, '4567');
  assert.ok(!('firstName' in r) && !('dob' in r) && !JSON.stringify(r).includes('SMITH'));
});

test('age is counted correctly on and before the birthday', () => {
  assert.strictEqual(parseId(card('12192005'), now).age, 21, 'birthday today counts as that age');
  assert.strictEqual(parseId(card('12202005'), now).age, 20, 'the birthday tomorrow has not come yet');
});

test('dates in year-first order are read too', () => {
  assert.strictEqual(parseAamvaDate('19900401'), '1990-04-01');
  assert.strictEqual(parseAamvaDate('04011990'), '1990-04-01');
  assert.strictEqual(parseAamvaDate('13451990'), null, 'not a real date');
});

test('expired IDs and unreadable scans are refused', () => {
  assert.match(parseId(card('04011990', '01012026'), now).error, /expired/);
  assert.match(parseId('hello there', now).error, /could not read/);
  assert.match(parseId(card('04011990').replace('DAJNY', ''), now).error, /could not read/, 'the state is required');
});
