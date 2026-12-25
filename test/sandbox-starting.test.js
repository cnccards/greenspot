// The sample-store sandbox shows a starting page, not an error, while its copy of the app is not ready yet.
const { test } = require('node:test');
const assert = require('node:assert');
const express = require('express');

test('while the sample store starts, a page shows a starting message and an API call gets a short text reply', async () => {
  process.env.DEMO_SANDBOX = 'on';
  delete require.cache[require.resolve('../lib/sandbox.js')];
  const { createSandbox } = require('../lib/sandbox.js');
  const sb = createSandbox({ port: 0 }); // never started, so it is not ready
  const app = express();
  app.use(sb.middleware);
  const server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await fetch(base + '/app.html', { headers: { Accept: 'text/html', Cookie: 'gs_demo=1' } });
    assert.strictEqual(page.status, 503);
    assert.strictEqual(page.headers.get('retry-after'), '4');
    assert.match(await page.text(), /The sample store is starting/);

    const api = await fetch(base + '/api/v1/status', { headers: { Accept: 'application/json', Cookie: 'gs_demo=1' } });
    assert.strictEqual(api.status, 503);
    assert.match(await api.text(), /The demo is starting/);
    assert.strictEqual(sb.isReady(), false);
  } finally {
    server.close();
    delete process.env.DEMO_SANDBOX;
  }
});
