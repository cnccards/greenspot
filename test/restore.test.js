const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
const { app } = require('../server');
const { checkBackup } = require('../lib/backup');
const { checkImport } = require('../lib/inventory-import');

let server, base;
before(() => new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); }));
after(() => new Promise(resolve => server.close(resolve)));

test('a backup downloads and passes the completeness check', async () => {
  const setup = await fetch(base + '/api/v1/setup', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ setupCode: 'test-admin-token', companyName: 'Restore Test Co', storeName: 'Main', state: 'NY', ownerName: 'Owner Person', email: 'owner@restore.example', password: 'long-enough-pass' }),
  });
  const setupBody = await setup.json();
  assert.strictEqual(setup.status, 201, JSON.stringify(setupBody));
  const res = await fetch(base + '/api/v1/backup', { headers: { Authorization: 'Bearer ' + setupBody.token } });
  assert.strictEqual(res.status, 200);
  const check = checkBackup(await res.json());
  assert.strictEqual(check.ok, true, check.problem);
  assert.ok(check.counts.stores >= 1);
});

test('a backup missing a required list is rejected', () => {
  assert.strictEqual(checkBackup({ inventory: [], customers: [], orders: [], staff: [], stores: [] }).ok, false);
});

test('a state package tag on a product is read, and a bad one is refused', () => {
  const good = checkImport('SKU,Product,Category,Grams,Price,Metrc Tag\nBLUE-1,Blue Dream,flower,3.5,40,1A4000000000000000001234');
  assert.strictEqual(good.rows[0].item.metrcTag, '1A4000000000000000001234');
  const bad = checkImport('SKU,Product,Category,Grams,Price,Metrc Tag\nBLUE-1,Blue Dream,flower,3.5,40,short');
  assert.match(bad.rows[0].errors.join(' '), /package tag/);
});
