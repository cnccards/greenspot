const { test } = require('node:test');
const assert = require('node:assert');
const { ruleAlerts } = require('../lib/rule-watch');

test('Nebraska shows as waiting on sign-off', () => {
  const alerts = ruleAlerts(new Date('2026-12-21T12:00:00Z'));
  assert.ok(alerts.some(a => a.state === 'NE' && a.kind === 'pending'));
});

test('rules not checked for 90 days are flagged as stale', () => {
  const alerts = ruleAlerts(new Date('2027-06-01T12:00:00Z'));
  assert.ok(alerts.some(a => a.state === 'FL' && a.kind === 'stale'));
  assert.ok(!ruleAlerts(new Date('2026-12-21T12:00:00Z')).some(a => a.kind === 'stale'));
});
