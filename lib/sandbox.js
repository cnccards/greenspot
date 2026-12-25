// Demo sandbox inside the live service.
// When DEMO_SANDBOX=on, the live app starts a second copy of itself as a child process in demo mode.
// Only visitors who signed in at the demo login (they hold the gs_demo cookie) are sent to the sandbox.
// Everyone else keeps using the live app. The sandbox has its own memory-only sample data, no database,
// no live secrets, and no email, so it cannot read or change real store data.
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const DEMO_COOKIE = 'gs_demo';
const ENTRY_PATHS = ['/demo-login.html', '/demo/login', '/demo/leave'];
// Keep only what the sandbox needs from the environment. Live secrets and the database are left out.
const KEEP_ENV = ['PATH', 'HOME', 'NODE_ENV', 'TZ', 'LANG'];

function enabledHere() {
  return process.env.DEMO_SANDBOX === 'on' && process.env.DEMO_MODE !== 'on' && process.env.DEMO_CHILD !== '1';
}

function hasDemoCookie(req) {
  return new RegExp(`(?:^|;\\s*)${DEMO_COOKIE}=`).test(req.headers.cookie || '');
}

function createSandbox({ port = Number(process.env.DEMO_SANDBOX_PORT) || 4100, serverFile = path.join(__dirname, '..', 'server.js') } = {}) {
  let child = null;
  let ready = false;
  let restartTimer = null;
  const childAdminToken = crypto.randomBytes(24).toString('hex');

  function childEnv() {
    const env = {};
    for (const k of KEEP_ENV) if (process.env[k] !== undefined) env[k] = process.env[k];
    return {
      ...env,
      PORT: String(port),
      DEMO_MODE: 'on',
      DEMO_DATA: 'on',
      DEMO_SANDBOX: 'off',
      DEMO_CHILD: '1',
      DEMO_PASSWORD: process.env.DEMO_PASSWORD || '',
      ADMIN_TOKEN: childAdminToken,
      FILE_STORE: 'off',
    };
  }

  function probe() {
    return new Promise(resolve => {
      const req = http.get({ host: '127.0.0.1', port, path: '/api/v1/status', timeout: 1500 }, r => { r.resume(); resolve(r.statusCode === 200); });
      req.on('error', () => resolve(false));
      req.on('timeout', () => { req.destroy(); resolve(false); });
    });
  }

  function waitReady(tries = 60) {
    return new Promise((resolve, reject) => {
      const tick = async (n) => {
        if (await probe()) { ready = true; return resolve(); }
        if (n <= 0) return reject(new Error('The demo sandbox did not start.'));
        setTimeout(() => tick(n - 1), 250);
      };
      tick(tries);
    });
  }

  function launch() {
    ready = false;
    const current = spawn(process.execPath, [serverFile], { env: childEnv(), stdio: ['ignore', 'inherit', 'inherit'] });
    child = current;
    current.on('exit', () => {
      if (child !== current) return; // this copy was stopped on purpose
      ready = false;
      child = null;
      recover(); // a crashed sandbox is started again and must answer before visitors are sent to it
    });
  }

  // Start a new copy after a crash, wait until it answers, and try again with a longer pause if it does not.
  let recoverAttempt = 0;
  function recover() {
    clearTimeout(restartTimer);
    const wait = Math.min(2000 * (2 ** recoverAttempt), 30000);
    restartTimer = setTimeout(() => {
      launch();
      waitReady().then(() => { recoverAttempt = 0; }, () => {
        recoverAttempt += 1;
        if (child) { const stuck = child; child = null; stuck.kill('SIGKILL'); }
        recover();
      });
    }, wait);
  }

  // A copy that is running but stops answering is replaced too (a frozen process never exits on its own).
  let misses = 0;
  const watchdog = setInterval(async () => {
    if (!child || !ready) return;
    if (await probe()) { misses = 0; return; }
    misses += 1;
    if (misses >= 3) {
      misses = 0;
      const stuck = child;
      child = null;
      ready = false;
      stuck.kill('SIGKILL');
      recover();
    }
  }, 10000);
  if (watchdog.unref) watchdog.unref();

  function start() {
    launch();
    return waitReady();
  }

  function stop() {
    clearTimeout(restartTimer);
    const old = child;
    child = null;
    ready = false;
    if (old) old.kill();
  }

  // Wipe the sandbox back to fresh sample data: stop the copy and start a new one.
  function restart() {
    clearTimeout(restartTimer);
    const old = child;
    child = null;
    ready = false;
    const gone = new Promise(resolve => {
      if (!old) return resolve();
      old.once('exit', resolve);
      old.kill();
    });
    return gone.then(() => start());
  }

  // While the sample store starts again, visitors see a calm page that refreshes itself, not an error.
  const STARTING_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="4"><title>Green Spot demo is starting</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f5f6f3;font-family:system-ui,sans-serif;color:#1d2b24}.box{text-align:center;max-width:420px;padding:1.5rem}h1{font-size:1.3rem;margin:0 0 .5rem}p{color:#5d6b63;line-height:1.5}.dot{display:inline-block;width:.6rem;height:.6rem;border-radius:50%;background:#24503c;margin:0 .15rem;animation:b 1s infinite alternate}.dot:nth-child(2){animation-delay:.25s}.dot:nth-child(3){animation-delay:.5s}@keyframes b{to{opacity:.2}}</style></head><body><div class="box"><h1>The sample store is starting</h1><p>This takes a few seconds. The page will open by itself.</p><p><span class="dot"></span><span class="dot"></span><span class="dot"></span></p></div></body></html>`;

  function forward(req, res) {
    if (!ready) {
      if (req.method === 'GET' && req.accepts('html')) return res.status(503).type('html').set('Retry-After', '4').send(STARTING_PAGE);
      res.status(503).type('text/plain').set('Retry-After', '4').send('The demo is starting. Refresh in a moment.');
      return;
    }
    const proxied = http.request({
      host: '127.0.0.1', port, method: req.method, path: req.originalUrl,
      headers: { ...req.headers, host: `127.0.0.1:${port}` },
    }, upstream => {
      res.writeHead(upstream.statusCode, upstream.headers);
      upstream.pipe(res);
    });
    proxied.on('error', () => {
      if (!res.headersSent) res.status(503).type('text/plain').send('The demo is starting. Refresh in a moment.');
      else res.end();
    });
    req.pipe(proxied);
  }

  // Put this first in the app, before the body parser, so the request body streams through unchanged.
  function middleware(req, res, next) {
    if (!enabledHere()) return next();
    if (req.path === '/demo/leave') {
      res.setHeader('Set-Cookie', `${DEMO_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
      return res.redirect('/');
    }
    if (req.path === '/demo/reset' && req.method === 'POST' && hasDemoCookie(req)) {
      return restart().then(
        () => res.json({ ok: true }),
        () => res.status(503).json({ error: 'The demo could not restart. Try again in a moment.' })
      );
    }
    if (ENTRY_PATHS.includes(req.path) || hasDemoCookie(req)) return forward(req, res);
    return next();
  }

  // Test hook: kill the running copy as if it had crashed. The sandbox should bring it back by itself.
  function crash() { if (child) child.kill('SIGKILL'); }

  return { middleware, start, stop, restart, crash, port, isReady: () => ready };
}

module.exports = { createSandbox, enabledHere, DEMO_COOKIE };
