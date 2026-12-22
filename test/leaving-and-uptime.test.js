const { test } = require('node:test');
const assert = require('node:assert');
const { createUptimeHistory } = require('../lib/uptime');
const { leavingCheck, AREAS } = require('../lib/leaving-check');

test('uptime counts one minute per minute, not per request', () => {
  let t = Date.UTC(2026, 11, 22, 12, 0, 0);
  const h = createUptimeHistory({}, () => t);
  h.beat(); h.beat(); // same minute
  t += 60000; h.beat();
  t += 60000; h.beat();
  const today = h.lastDays(1)[0];
  assert.strictEqual(today.date, '2026-12-22');
  assert.strictEqual(today.uptimePercent, Math.round((3 / 1440) * 10000) / 100);
});

test('uptime shows the server errors and requests for the day', () => {
  const t = Date.UTC(2026, 11, 22, 12, 0, 0);
  const h = createUptimeHistory({}, () => t);
  h.record(200); h.record(200); h.record(503);
  const today = h.lastDays(1)[0];
  assert.strictEqual(today.requests, 3);
  assert.strictEqual(today.serverErrors, 1);
});

test('a day with no minutes up shows 0 percent, and the saved history comes back', () => {
  const t = Date.UTC(2026, 11, 22, 12, 0, 0);
  const h = createUptimeHistory({}, () => t);
  h.beat();
  const saved = h.export();
  const again = createUptimeHistory(saved, () => t);
  assert.strictEqual(again.lastDays(1)[0].uptimePercent > 0, true);
  const empty = createUptimeHistory({}, () => t).lastDays(2);
  assert.deepStrictEqual(empty.map(d => d.uptimePercent), [0, 0]);
});

test('the leaving check passes when every area is in the export with the same count', () => {
  const live = {};
  AREAS.forEach(a => { live[a.key] = [{ id: 1 }, { id: 2 }]; });
  live.company = { name: 'Test Co' };
  const exported = JSON.parse(JSON.stringify(live));
  const r = leavingCheck(exported, live);
  assert.strictEqual(r.passed, true);
  assert.strictEqual(r.areas.length, AREAS.length + 1);
});

test('the leaving check fails when an area is missing from the export', () => {
  const live = {};
  AREAS.forEach(a => { live[a.key] = [{ id: 1 }]; });
  live.company = { name: 'Test Co' };
  const exported = JSON.parse(JSON.stringify(live));
  delete exported.customers;
  const r = leavingCheck(exported, live);
  assert.strictEqual(r.passed, false);
  assert.strictEqual(r.areas.find(a => a.key === 'customers').included, false);
});
