// Specials in store hours, tag audiences, lot tags and sold percentage, and the car on curbside arrival.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { inSendWindow, storeHour, matchBuyersForTag } = require('../lib/deals');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const server = read('server.js');
const app = read('public/app.html');
const order = read('public/order.html');

test('specials go out only between 9 AM and 9 PM store time', () => {
  const ny = 'America/New_York';
  assert.equal(storeHour(ny, Date.parse('2026-12-27T14:00:00Z')), 9);
  assert.equal(inSendWindow(ny, Date.parse('2026-12-27T14:00:00Z')), true);   // 9 AM
  assert.equal(inSendWindow(ny, Date.parse('2026-12-28T01:59:00Z')), true);   // 8:59 PM
  assert.equal(inSendWindow(ny, Date.parse('2026-12-28T02:00:00Z')), false);  // 9 PM
  assert.equal(inSendWindow(ny, Date.parse('2026-12-28T04:00:00Z')), false);  // 11 PM
  assert.equal(inSendWindow(ny, Date.parse('2026-12-27T12:00:00Z')), false);  // 7 AM
});

test('the window follows the store timezone, not the server clock', () => {
  const instant = Date.parse('2026-12-27T14:00:00Z');   // 9 AM in New York, 6 AM in Los Angeles
  assert.equal(inSendWindow('America/New_York', instant), true);
  assert.equal(inSendWindow('America/Los_Angeles', instant), false);
});

test('a tag audience reaches anyone who bought a strain with that tag, and says which one', () => {
  const now = Date.parse('2026-12-27T15:00:00Z');
  const people = [
    { id: 1, name: 'Ana Ruiz', pastPurchases: ['Gelato'], lastVisit: '2026-12-20T15:00:00Z' },
    { id: 2, name: 'Ben Ortiz', pastPurchases: ['Blue Dream'], lastVisit: '2026-12-01T15:00:00Z' },
    { id: 3, name: 'Cy Park', pastPurchases: [], lastVisit: null },
  ];
  const got = matchBuyersForTag('sedating hybrid', ['Gelato', 'Wedding Cake'], people, now);
  assert.deepEqual(got.map(g => g.id), [1]);
  assert.match(got[0].line, /^Ana, sedating hybrid is on special today\. You bought Gelato before, 7 days ago\.$/);
});

test('the server wires the send window into both special routes, with a test switch', () => {
  assert.equal((server.match(/const late = sendWindowProblem\(storeId\);/g) || []).length, 2);
  assert.match(server, /process\.env\.QUIET_HOURS === 'off'/);
  assert.match(server, /function reachFor\(storeId, strain, audience, people\)/);
  assert.equal((server.match(/const reached = reachFor\(storeId, strain, audience, people\);/g) || []).length, 2);
  assert.match(server, /\['strain', 'lapsed', 'flower', 'tag'\]/);
  assert.match(read('package.json'), /QUIET_HOURS=off node --test/);
});

test('lots keep their posted grams and tags, and tags are cleaned', () => {
  assert.match(server, /postedQuantity: quantity, tags: tagCheck\.tags/);
  assert.match(read('lib/message-check.js'), /\[\\u0000-\\u001f\]/);
  assert.match(read('lib/message-check.js'), /\.slice\(0, 8\)/);
});

test('a shopper can add an optional car when they park, and staff see it', () => {
  assert.match(server, /o\.vehicle = parseVehicle\(req\.body && req\.body\.vehicle\);/);
  assert.match(server, /vehicle: o\.vehicle \|\| null/);
  assert.match(order, /id="carMake-\$\{o\.id\}"/);
  assert.match(order, /JSON\.stringify\(\{ vehicle: \{ make, color \} \}\)/);
  assert.match(app, /Car: \$\{esc\(\[o\.vehicle\.color, o\.vehicle\.make\]/);
});

test('the stock table shows tags and how much of a lot has sold', () => {
  assert.match(app, /function soldLine\(p\)/);
  assert.match(app, /% sold of \$\{esc\(p\.postedQuantity\)\} g posted/);
  assert.match(app, /\(p\.tags \|\| \[\]\)\.map\(t => `<span class="tag">/);
});
