// The sample store recovers by itself after its copy crashes, and the service answers again.
const { test } = require('node:test');
const assert = require('node:assert');

const wait = ms => new Promise(r => setTimeout(r, ms));

test('after the sample store copy crashes, it starts again without a manual reset', { timeout: 90000 }, async () => {
  process.env.DEMO_SANDBOX = 'on';
  process.env.DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'sandbox-test-pass';
  process.env.ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'sandbox-test-admin';
  delete require.cache[require.resolve('../lib/sandbox.js')];
  const { createSandbox } = require('../lib/sandbox.js');
  const sb = createSandbox({ port: 4391 });
  try {
    await sb.start();
    assert.strictEqual(sb.isReady(), true, 'the copy is ready after start');

    sb.crash();
    // Give the process a moment to exit, then wait for the sandbox to report ready again.
    let down = false;
    for (let i = 0; i < 50; i++) { if (!sb.isReady()) { down = true; break; } await wait(100); }
    assert.ok(down, 'the crash is noticed');

    let back = false;
    for (let i = 0; i < 150; i++) { if (sb.isReady()) { back = true; break; } await wait(200); }
    assert.ok(back, 'the sample store comes back within about 30 seconds');
  } finally {
    sb.stop();
    await wait(300);
    delete process.env.DEMO_SANDBOX;
  }
});
