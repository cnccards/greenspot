const { test } = require('node:test');
const assert = require('node:assert');
const { quote } = require('../lib/pricing');
const { linkProblem, quantify } = require('../lib/shadow-link');
const { openTrail } = require('../lib/shadow-trail');

test('the list price is one bill per store, and the second store costs less', () => {
  const one = quote(1);
  assert.strictEqual(one.monthly, 299);
  const three = quote(3);
  assert.strictEqual(three.monthly, 299 + 249 + 249);
  const year = quote(1, { annual: true });
  assert.strictEqual(year.year, Math.round(299 * 12 * 0.9));
  assert.match(quote(0).error, /1 to 200/);
});

test('a shadow link must be a public https file', () => {
  assert.match(linkProblem('http://files.example/sales.csv'), /https/);
  assert.match(linkProblem('https://10.0.0.5/sales.csv'), /private/);
  assert.match(linkProblem('https://localhost/sales.csv'), /private/);
  assert.match(linkProblem('https://user:pass@files.example/a.csv'), /password/);
  assert.strictEqual(linkProblem('https://docs.example/spreadsheets/export?format=csv'), null);
});

test('the dollar report uses the file and the minutes you set, and does not call blocked sales profit', () => {
  const trail = openTrail(7, '2026-06-01');
  const uploads = ['2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04', '2026-06-05'].map(day => ({
    day,
    totals: { sales: 1, revenue: 40 },
    items: [{ kind: 'block', reason: 'No ID check recorded for this sale', amount: 40 }],
  }));
  const out = quantify({ trail, uploads, today: '2026-06-05', minutesEach: 6, hourlyCost: 30, stores: 1 });
  assert.strictEqual(out.ready, true);
  assert.strictEqual(out.window.flags, 5);
  assert.strictEqual(out.window.blockedRevenue, 200);
  assert.ok(out.year.labor > 0);
  assert.strictEqual(out.year.software, 299 * 12);
  assert.match(out.exposureNote, /not profit/);
  assert.match(out.formula, /6 minutes/);
});
