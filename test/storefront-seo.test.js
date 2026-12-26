// Storefront: robots and sitemap list only public pages and open menus; the manifest lets shoppers install the shop.
const crypto = require('crypto');
process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

let server, base;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
after(() => new Promise(resolve => server.close(resolve)));

test('robots.txt keeps staff and API pages out and points to the sitemap', async () => {
  const r = await fetch(base + '/robots.txt');
  assert.strictEqual(r.status, 200);
  const text = await r.text();
  for (const p of ['Disallow: /api/', 'Disallow: /app.html', 'Disallow: /cs.html', 'Disallow: /owner.html']) assert.ok(text.includes(p), p);
  assert.ok(text.includes(`Sitemap: ${base}/sitemap.xml`));
});

test('sitemap lists public pages and open store menus, and no staff pages', async () => {
  const r = await fetch(base + '/sitemap.xml');
  assert.strictEqual(r.status, 200);
  assert.match(r.headers.get('content-type'), /xml/);
  const text = await r.text();
  assert.ok(text.includes(`<loc>${base}/stores.html</loc>`));
  assert.ok(/menu\.html\?store=\d+/.test(text), 'at least one menu is listed');
  assert.ok(!text.includes('app.html') && !text.includes('/api/'), 'no staff or API pages');
});

test('the shop manifest names the shop and has an icon', async () => {
  const r = await fetch(base + '/manifest.webmanifest');
  assert.strictEqual(r.status, 200);
  const m = await r.json();
  assert.strictEqual(m.name, 'Green Spot shop');
  assert.strictEqual(m.display, 'standalone');
  assert.ok(m.icons && m.icons[0].src === '/icon.svg');
  const icon = await fetch(base + '/icon.svg');
  assert.strictEqual(icon.status, 200);
});

test('the menu page sets a description and a Store listing once its menu loads', () => {
  const menu = fs.readFileSync(path.join(__dirname, '..', 'public', 'menu.html'), 'utf8');
  assert.ok(menu.includes("setStoreSeo(d.store, d.products.length)"));
  assert.ok(menu.includes("'@type': 'Store'"));
});
