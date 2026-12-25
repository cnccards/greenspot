const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');

test('an unknown API address answers with JSON, not an HTML page', async () => {
  const port = 4900 + Math.floor(Math.random() * 90);
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(port), FILE_STORE: 'off', DEMO_MODE: 'off' },
    stdio: 'ignore',
  });
  try {
    let res;
    for (let i = 0; i < 50; i++) {
      try { res = await fetch(`http://127.0.0.1:${port}/api/v1/does-not-exist`); break; }
      catch { await new Promise(r => setTimeout(r, 100)); }
    }
    assert.ok(res, 'server did not start');
    assert.strictEqual(res.status, 404);
    assert.match(res.headers.get('content-type') || '', /application\/json/);
    const body = await res.json();
    assert.ok(body.error);
  } finally {
    child.kill();
  }
});
