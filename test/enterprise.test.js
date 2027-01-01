const { test } = require('node:test');
const assert = require('node:assert');
const { passwordProblem, policyProblem, planStoreBatch, publicSessions, launchChecks } = require('../lib/enterprise');

test('the default password rule stays at 8 characters and does not demand a mix', () => {
  assert.strictEqual(passwordProblem('short'), 'Password must be at least 8 characters');
  assert.strictEqual(passwordProblem('long-enough'), null);
  assert.strictEqual(passwordProblem('letters-only-here', { minLength: 12, requireMix: true }), 'Password needs a letter and a number');
  assert.strictEqual(passwordProblem('letters-and-1', { minLength: 12, requireMix: true }), null);
});

test('a password policy refuses a length outside 8 to 64', () => {
  assert.match(policyProblem({ minLength: 7, requireMix: false }), /8 to 64/);
  assert.match(policyProblem({ minLength: 10, requireMix: 'yes' }), /letter and a number/);
  assert.strictEqual(policyProblem({ minLength: 12, requireMix: true }), null);
});

test('a store batch stops at 25 and refuses a repeated name', () => {
  assert.match(planStoreBatch([], []).error, /at least one/);
  const tooMany = planStoreBatch(Array.from({ length: 26 }, (_, i) => ({ name: 'Store ' + i })), []);
  assert.match(tooMany.error, /25/);
  const again = planStoreBatch([{ name: 'Harbor' }, { name: ' harbor ' }], ['Main']);
  assert.match(again.error, /already on the list/);
  const ok = planStoreBatch([{ name: 'Harbor', state: 'MI' }], ['Main']);
  assert.strictEqual(ok.stores.length, 1);
  assert.strictEqual(ok.stores[0].state, 'MI');
});

test('a session list names the person and never the token', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  const rows = publicSessions([
    { id: 1, staffId: 4, tokenHash: 'abc', createdAt: '2026-06-15T11:00:00Z', expiresAt: '2026-07-15T11:00:00Z' },
    { id: 2, staffId: 0, supportGrantId: 9, tokenHash: 'hid', expiresAt: '2026-07-15T11:00:00Z' },
    { id: 3, staffId: 4, tokenHash: 'old', expiresAt: '2020-01-01T00:00:00Z' },
  ], [{ id: 4, name: 'Ada Owner', email: 'ada@example.com' }], 'abc', now);
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].name, 'Ada Owner');
  assert.strictEqual(rows[0].current, true);
  assert.strictEqual(rows[0].tokenHash, undefined);
});

test('launch checks say what this copy has and what a contract still needs', () => {
  const open = launchChecks({});
  assert.ok(open.onThisCopy.every(c => c.done === false));
  assert.ok(open.beforeAContract.some(c => /SOC 2/.test(c.need)));
  const ready = launchChecks({ DATABASE_URL: 'postgres://local', RESEND_API_KEY: 'k', EMAIL_FROM: 'a@b.c', PUBLIC_ORIGIN: 'https://shop.example', DEMO_MODE: 'off', ADMIN_TOKEN: 'x' });
  assert.ok(ready.onThisCopy.every(c => c.done === true));
  assert.ok(ready.beforeAContract.every(c => !c.done));
});
