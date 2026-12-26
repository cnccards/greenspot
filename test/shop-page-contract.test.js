// The shop page must send what the server requires, so a customer can finish a delivery order in the browser.
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const assert = require('node:assert');

const shop = fs.readFileSync(path.join(__dirname, '..', 'public', 'order.html'), 'utf8');

test('delivery consent box exists in the shop and is sent with delivery orders', () => {
  assert.ok(shop.includes('id="deliveryAgree"'), 'shop has the consent checkbox');
  assert.ok(/body\.deliveryConsent\s*=\s*\$\('deliveryAgree'\)\.checked/.test(shop), 'placeOrder sends deliveryConsent');
});

test('server still requires delivery consent', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.ok(server.includes("req.body.deliveryConsent !== true"));
});
