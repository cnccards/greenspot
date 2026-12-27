// Static contract checks for the public landing page (public/index.html).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

test('sample lots: four static cards with lab status and Accept or Hold', () => {
  const cards = html.match(/<article class="lot"/g) || [];
  assert.equal(cards.length, 4);
  assert.match(html, /Lab: <b>Pending<\/b>|Pending/);
  assert.match(html, /class="badge hold"/);
  assert.match(html, /class="badge accept"/);
  assert.match(html, /id="lots-box"/);
});

test('sample lots: no live loader and no broken escape map left', () => {
  assert.ok(!html.includes('loadLots'));
  assert.ok(!html.includes('lots-grid'));
  assert.ok(!/function esc\(/.test(html));
});

test('age check is a bottom bar that blurs lots until confirmed', () => {
  assert.match(html, /<div class="agebar" id="gate"[^>]*hidden/);
  assert.match(html, /function confirmAge\(/);
  assert.match(html, /\.gated \{/);
  assert.ok(!/class="gate"/.test(html));
});

test('hero has exactly two buttons: primary and outline', () => {
  const hero = html.slice(html.indexOf('<section class="hero'), html.indexOf('</section>', html.indexOf('<section class="hero')));
  assert.equal((hero.match(/<a class="btn/g) || []).length, 2);
  assert.match(hero, /class="btn primary"[^>]*>Request a demo</);
  assert.match(hero, /class="btn ghost"[^>]*>See it in action</);
});

test('note builder: discount is offer-only and custom note has an editable ITEM', () => {
  assert.match(html, /The offer only—skip the thank-you\./);
  assert.match(html, /<textarea id="noteText"/);
  assert.match(html, /const ITEM = 'Gelato'/);
  assert.match(html, /function updateCustom\(/);
});

test('headings and short intro lines use text-wrap: balance', () => {
  assert.match(html, /h1, h2, h3, \.lead, \.hero p, \.menu-head p \{\s*text-wrap: balance;/);
});

test('grower lot section shows a visual lot card, not a bullet list', () => {
  assert.match(html, /<article class="incoming"/);
  assert.ok(!/<ol class="path"/.test(html));
});
