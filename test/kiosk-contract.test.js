// Counter kiosk: the shop page in kiosk mode enlarges its controls and signs a quiet customer out.
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const assert = require('node:assert');

test('order.html has a counter kiosk mode with an idle sign-out and a notice', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'order.html'), 'utf8');
  assert.ok(page.includes("new URLSearchParams(location.search).get('kiosk') === '1'"));
  assert.ok(page.includes("Math.min(300, Math.max(15, Number(new URLSearchParams(location.search).get('idle')) || 90))"));
  assert.ok(page.includes("sessionStorage.setItem('kioskEnded', '1');"));
  assert.ok(page.includes('body.kiosk .btn { min-height: 56px;'));
});
