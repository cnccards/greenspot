// Arrival timer and bright-screen mode on the staff floor.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.html'), 'utf8');

test('every arrival path records arrivedAt once, and the shopper view exposes it', () => {
  assert.match(server, /order\.arrived = true; order\.status = 'arrived'; order\.arrivedAt = order\.arrivedAt \|\| new Date\(\)\.toISOString\(\)/);
  assert.match(server, /o\.arrivedAt = o\.arrivedAt \|\| new Date\(\)\.toISOString\(\);\n  o\.parkingSpot = spot;/);
  assert.match(server, /o\.arrived = true; o\.status = 'arrived'; o\.arrivedAt = new Date\(\)\.toISOString\(\);/);
  assert.match(server, /arrivedAt: o\.arrivedAt \|\| null/);
});

test('staff floor shows the waiting time on arrived cards that are not ready', () => {
  assert.match(app, /Math\.round\(\(Date\.now\(\) - Date\.parse\(o\.arrivedAt\)\) \/ 60000\)/);
  assert.match(app, /Just arrived/);
  assert.match(app, /Waiting ' \+ waitMin \+ ' min/);
});

test('staff floor has a bright-screen mode that persists and enlarges the big buttons', () => {
  assert.match(app, /id="sunToggle"/);
  assert.match(app, /function toggleSun\(/);
  assert.match(app, /localStorage\.setItem\('gsSun'/);
  assert.match(app, /body\.sun \.btn\.huge \{ min-height: 88px/);
});
