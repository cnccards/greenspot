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
      restartTimer = setTimeout(launch, 2000); // restart the sandbox if it crashes
    });
  }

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

  function forward(req, res) {
    if (!ready) {
      res.status(503).type('text/plain').send('The demo is starting. Refresh in a moment.');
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

  return { middleware, start, stop, restart, port, isReady: () => ready };
}

module.exports = { createSandbox, enabledHere, DEMO_COOKIE };
