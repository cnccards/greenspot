// Phone layout: wide tables scroll inside their card on small screens, so a screen never pushes the whole page sideways.
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const assert = require('node:assert');

test('the staff app scrolls wide tables inside their card on phones', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.html'), 'utf8');
  assert.ok(app.includes('@media (max-width: 600px) { table { display: block; overflow-x: auto; max-width: 100%; } }'));
});
