// The API reference must list every /api route in server.js, so it does not drift from the code.
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const assert = require('node:assert');

test('docs/api-reference.md lists every /api route in server.js', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const doc = fs.readFileSync(path.join(__dirname, '..', 'docs', 'api-reference.md'), 'utf8');
  const routes = new Set();
  for (const m of src.matchAll(/^app\.(get|post|put|delete|patch)\('([^']+)'/gm)) {
    const p = m[2].replace(/\\\\d\+/g, '#');
    if (p.startsWith('/api/')) routes.add(`| ${m[1].toUpperCase()} | \`${p}\` |`);
  }
  assert.ok(routes.size > 150, 'found the routes');
  const missing = [...routes].filter(r => !doc.includes(r.replace(/\s+\|$/, '')));
  assert.deepStrictEqual(missing.slice(0, 5), [], 'routes missing from the reference');
});
