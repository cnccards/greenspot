// Grower link and sell-through, tag claim checks, customer list import, exit-bag sign-up, and share previews.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { claimProblem, checkedTags } = require('../lib/message-check');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const server = read('server.js');
const app = read('public/app.html');
const portal = read('public/grower-portal.html');
const signup = read('public/stay-in-touch.html');

test('tags describe the product and cannot make medical claims', () => {
  assert.equal(claimProblem('sedating hybrid'), null);
  assert.equal(claimProblem('citrus'), null);
  assert.match(claimProblem('helps with anxiety'), /medical claim/);
  assert.match(claimProblem('cures pain'), /medical claim/);
  assert.ok(checkedTags(['cures pain']).error);
  assert.ok(checkedTags('good for insomnia').error);
});

test('tags are trimmed, de-duplicated, and capped at eight', () => {
  assert.deepEqual(checkedTags('Citrus, citrus , sedating'), { tags: ['Citrus', 'citrus', 'sedating'] });
  const many = Array.from({ length: 12 }, (_, i) => 'tag' + i);
  assert.equal(checkedTags(many).tags.length, 8);
  assert.equal(checkedTags(['x'.repeat(80)]).tags[0].length, 40);
});

test('accepting a grower offer links the lot to the grower and keeps posted grams and the accept time', () => {
  assert.match(server, /growerId: offer\.growerId, postedQuantity: offer\.quantity, acceptedAt: new Date\(\)\.toISOString\(\), tags: tagCheck\.tags/);
  assert.match(server, /const tagCheck = checkedTags\(\(req\.body \|\| \{\}\)\.tags\);/);
});

test('a grower sees only their own lots, as totals with no store or buyer names', () => {
  const route = server.slice(server.indexOf("app.get('/api/grower/sell-through'"), server.indexOf("app.post('/api/v1/customers/import'"));
  assert.match(route, /i\.growerId === req\.grower\.id/);
  assert.match(route, /soldPct: Math\.round/);
  assert.ok(!/storeId|storeName|buyer|customerId/.test(route), 'no store or buyer fields in the grower view');
  assert.match(portal, /loadSellThrough\(\)/);
  assert.match(portal, /Totals only/);
});

test('customer list import needs a name and a contact, and only marks yes as marketing', () => {
  assert.match(server, /if \(!name\) return result\.skipped\.push/);
  assert.match(server, /Needs an email or a phone/);
  assert.match(server, /const yes = \['yes', 'y', 'true', '1'\]\.includes/);
  assert.match(server, /pastPurchases: strain \? \[strain\] : \[\], marketingOptIn: yes, storeId,/);
  assert.match(server, /requirePerm\('customers_edit'\), \(req, res\) => \{\n  const storeId/);
  assert.match(app, /Bring in your list/);
  assert.match(app, /api\('\/api\/v1\/customers\/import'/);
});

test('the exit-bag sign-up leaves marketing off unless the person ticks it', () => {
  assert.match(server, /const marketing = b\.marketing === true;/);
  assert.match(server, /if \(marketing\) existing\.marketingOptIn = true;/);
  assert.match(signup, /<input id="marketing" type="checkbox">/);
  assert.match(signup, /noindex/);
});

test('the share preview uses an absolute image address when PUBLIC_URL is set, before static files are served', () => {
  const route = server.indexOf("app.get(['/', '/index.html']");
  const stat = server.indexOf('app.use(express.static(path.join(__dirname, \'public\')));');
  assert.ok(route > 0 && stat > route, 'the route is registered before static files');
  assert.match(server, /process\.env\.PUBLIC_URL/);
});

test('the staff special form can send to a tag, and accepting a lot takes tags', () => {
  assert.match(app, /id="dealTag"/);
  assert.match(app, /audience: 'tag'/);
  assert.match(app, /id="tags-\$\{o\.id\}"/);
});

test('a refused tag leaves the grower offer waiting, so the check runs before the offer is marked accepted', () => {
  const at = server.indexOf("app.post('/api/v1/grower/offers/:id(\\\\d+)/accept'");
  const body = server.slice(at, server.indexOf('\n});', at));
  assert.ok(body.indexOf('checkedTags((req.body || {}).tags)') > 0);
  assert.ok(body.indexOf('checkedTags((req.body || {}).tags)') < body.indexOf("offer.status = 'accepted'"));
});
