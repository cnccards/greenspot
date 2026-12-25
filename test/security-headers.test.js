const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');

test('every response carries basic browser security headers', async () => {
  const port = 4400 + Math.floor(Math.random() * 500);
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(port), FILE_STORE: 'off', DEMO_MODE: 'off' },
    stdio: 'ignore',
  });
  try {
    let res;
    for (let i = 0; i < 50; i++) {
      try { res = await fetch(`http://127.0.0.1:${port}/api/v1/health`); break; }
      catch { await new Promise(r => setTimeout(r, 100)); }
    }
    assert.ok(res, 'server did not start');
    assert.strictEqual(res.headers.get('x-content-type-options'), 'nosniff');
    assert.strictEqual(res.headers.get('x-frame-options'), 'DENY');
    assert.strictEqual(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.strictEqual(res.headers.get('strict-transport-security'), null, 'HSTS only over https');
  } finally {
    child.kill();
  }
});
