const { test } = require('node:test');
const assert = require('node:assert');
const { charge } = require('../lib/pay');
const { runFormatCheck } = require('../lib/metrc-sandbox');
const { timeSample } = require('../lib/switch-time');

test('pay by bank approves a normal account and declines one ending in 0000, before any sale', () => {
  const ok = charge({ method: 'ach', payment: { account: '123456789' } });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.live, false);
  assert.strictEqual(ok.processor, 'sandbox');
  assert.strictEqual(ok.last4, '6789');
  const no = charge({ method: 'ach', payment: { account: '12340000' } });
  assert.strictEqual(no.ok, false);
  assert.match(no.error, /declined/);
});

test('PIN debit needs four digits and declines the test card 0000', () => {
  assert.strictEqual(charge({ method: 'pin_debit', payment: { last4: '4242', pin: '12' } }).ok, false);
  assert.strictEqual(charge({ method: 'pin_debit', payment: { last4: '0000', pin: '1234' } }).ok, false);
  const ok = charge({ method: 'pin_debit', payment: { last4: '4242', pin: '1234' } });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(ok.ref, 'PD-4242');
});

test('the Michigan receipt check accepts a complete receipt and says it is not the state', async () => {
  const result = await runFormatCheck();
  assert.strictEqual(result.accepted, true);
  assert.strictEqual(result.live, false);
  assert.strictEqual(result.state, 'MI');
  assert.match(result.note, /not the state sandbox/);
  assert.ok(result.ms >= 0);
});

test('the sample import is timed and is not called a customer store', () => {
  const result = timeSample();
  assert.strictEqual(result.customerStore, false);
  assert.strictEqual(result.sample, true);
  assert.strictEqual(result.products.valid, 2);
  assert.strictEqual(result.sales.imported, 3);
  assert.ok(result.ms >= 0);
  assert.match(result.note, /not a customer store/);
});
