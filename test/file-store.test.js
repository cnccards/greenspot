const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createFileStore } = require('../lib/file-store');

test('a file store reloads what it saved', async () => {
  const file = path.join(os.tmpdir(), `greenspot-${Date.now()}.json`);
  const store = createFileStore(file);
  await store.init();
  assert.strictEqual(await store.load(), null);
  await store.save(JSON.stringify({ orders: [{ id: 1 }] }));
  const again = createFileStore(file);
  assert.deepStrictEqual(await again.load(), { orders: [{ id: 1 }] });
  await fs.promises.unlink(file);
});
