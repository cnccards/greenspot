// Password gate for the demo pages (note, here, grower) and the API routes they use.
// The password comes from the DEMO_PASSWORD setting. If it is not set, nobody gets in.
const crypto = require('crypto');

const GATED_PAGES = ['/note.html', '/here.html', '/grower.html', '/demo-walkthrough.html', '/demo-live.html', '/demo.html'];
// /api/grower/offers is not here: it now needs a grower sign-in (see server.js).
const GATED_APIS = ['/api/note', '/api/here', '/api/account/stores'];
const COOKIE = 'gs_demo';
const OPEN_IN_DEMO = ['/demo-login.html', '/demo/login', '/api/v1/status', '/api/v1/support-promise'];
const HOURS = 12;

function createDemoGate(password = process.env.DEMO_PASSWORD, { all = false } = {}) {
  const tokens = new Map(); // token -> expiry time (ms)

  function passwordMatches(given) {
    if (!password || typeof given !== 'string') return false;
    const a = crypto.createHash('sha256').update(given).digest();
    const b = crypto.createHash('sha256').update(password).digest();
    return crypto.timingSafeEqual(a, b);
  }

  function tokenFrom(req) {
    const raw = req.headers.cookie || '';
    const m = raw.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
    return m ? m[1] : null;
  }

  function isAllowed(req) {
    const token = tokenFrom(req);
    if (!token || !tokens.has(token)) return false;
    if (tokens.get(token) < Date.now()) { tokens.delete(token); return false; }
    return true;
  }

  function login(req, res) {
    if (!passwordMatches(req.body && req.body.password)) {
      return res.status(401).json({ error: 'Wrong password.' });
    }
    const token = crypto.randomBytes(32).toString('hex');
    tokens.set(token, Date.now() + HOURS * 3600 * 1000);
    res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${HOURS * 3600}`);
    res.json({ ok: true });
  }

  function middleware(req, res, next) {
    const p = req.path;
    if (p === '/demo/login' && req.method === 'POST') return login(req, res);
    const gated = all ? !OPEN_IN_DEMO.includes(p) : (GATED_PAGES.includes(p) || GATED_APIS.includes(p));
    if (!gated || isAllowed(req)) return next();
    if (p.startsWith('/api/')) return res.status(401).json({ error: 'Demo password required.' });
    return res.redirect('/demo-login.html');
  }

  return { middleware, passwordMatches, isAllowed, _tokens: tokens };
}

module.exports = { createDemoGate, GATED_PAGES, GATED_APIS };
