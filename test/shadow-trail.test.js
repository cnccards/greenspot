const { test } = require('node:test');
const assert = require('node:assert');
const { openTrail, trailBrief } = require('../lib/shadow-trail');

const day = (date, extra = []) => ({
  day: date,
  totals: { sales: 2, revenue: 80 },
  items: extra,
});

test('a trail is 7 or 14 days and names its last day', () => {
  assert.match(openTrail(10, '2026-06-01').error, /7-day or a 14-day/);
  const week = openTrail(7, '2026-06-01');
  assert.strictEqual(week.endsOn, '2026-06-07');
  assert.strictEqual(openTrail(14, '2026-06-01').endsOn, '2026-06-14');
});

test('two days is a progress note, not a leave-behind', () => {
  const trail = openTrail(7, '2026-06-01');
  const brief = trailBrief({ trail, today: '2026-06-03', uploads: [day('2026-06-01'), day('2026-06-02')] });
  assert.strictEqual(brief.status, 'running');
  assert.strictEqual(brief.readyToShow, false);
  assert.ok(brief.missing.includes('2026-06-03'));
  assert.match(brief.text, /not the brief to leave behind/);
  assert.match(brief.text, /does not estimate fines/);
});

test('five days with an ID gap is ready to show, and names only that gap', () => {
  const trail = openTrail(7, '2026-06-01');
  const uploads = ['2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04', '2026-06-05'].map((d, i) =>
    day(d, i === 0 ? [{ kind: 'block', reason: 'No ID check recorded for this sale' }] : []));
  const brief = trailBrief({ trail, today: '2026-06-05', uploads });
  assert.strictEqual(brief.status, 'ready');
  assert.strictEqual(brief.helps.length, 1);
  assert.strictEqual(brief.helps[0].id, 'id');
  assert.match(brief.text, /stopped the sale until an ID was checked/);
  assert.match(brief.text, /does not estimate fines/);
  assert.doesNotMatch(brief.helps[0].say, /saved|fine/);
});

test('a window that ends with too few files is not ready', () => {
  const trail = openTrail(7, '2026-06-01');
  const brief = trailBrief({ trail, today: '2026-06-10', uploads: [day('2026-06-01'), day('2026-06-02')] });
  assert.strictEqual(brief.status, 'short');
  assert.match(brief.headline, /missing files/);
});

test('days outside the window are not counted', () => {
  const trail = openTrail(7, '2026-06-01');
  const brief = trailBrief({ trail, today: '2026-06-02', uploads: [day('2026-05-01', [{ kind: 'block', reason: 'No ID check recorded for this sale' }])] });
  assert.strictEqual(brief.coveredDays, 0);
  assert.strictEqual(brief.helps.length, 0);
});
