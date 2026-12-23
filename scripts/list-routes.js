// Writes docs/api-routes.md from server.js: every API route, how it is called, and what login it needs.
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const lines = src.split('\n');
const rows = [];
lines.forEach((line, i) => {
  const m = line.match(/^app\.(get|post|put|patch|delete)\('(\/api\/[^']*)'/);
  if (!m) return;
  const need = /requireGreenSpotAdmin/.test(line) ? 'Green Spot admin' : /requireAdmin/.test(line) ? 'Staff login' : 'Public';
  const perm = (line.match(/requirePerm\('([^']+)'\)/) || [])[1];
  rows.push({ method: m[1].toUpperCase(), path: m[2].replace(/\\d/g, '#').replace(/\\\\/g, '\\'), need: perm ? `${need}, permission: ${perm}` : need });
});
const out = ['# Green Spot API routes', '', 'Generated from server.js by `node scripts/list-routes.js`. Do not edit by hand.', '',
  '| Method | Path | Who can call it |', '| --- | --- | --- |',
  ...rows.map(r => `| ${r.method} | \`${r.path}\` | ${r.need} |`), ''];
fs.writeFileSync(path.join(__dirname, '..', 'docs', 'api-routes.md'), out.join('\n'));
console.log(`${rows.length} routes written to docs/api-routes.md`);
