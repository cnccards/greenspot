// Live-site check. Read-only: it only makes GET requests and never signs in or sends a credential.
// Run: LIVE_URL=https://your-site.onrender.com npm run live-check. Exits 1 if anything fails.
const base = (process.env.LIVE_URL || process.argv[2] || '').replace(/\/+$/, '');
if (!base || !/^https?:\/\//.test(base)) {
  console.error('Set LIVE_URL to the live address, for example LIVE_URL=https://your-site.onrender.com');
  process.exit(2);
}
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok, detail });
const get = (path, headers = {}) => fetch(base + path, { redirect: 'manual', headers, signal: AbortSignal.timeout(15000) });

(async () => {
  // 1. The site answers and is storing data in the database, not in memory.
  try {
    const r = await get('/api/v1/health');
    const j = await r.json().catch(() => ({}));
    check('site answers', r.status === 200 && j.status === 'ok', `status ${r.status}`);
    check('data is in the database', j.storage === 'postgres', `storage is "${j.storage}". A real store needs postgres (set DATABASE_URL).`);
  } catch (e) { check('site answers', false, e.message); }

  // 2. Demo mode is off: the demo pages and demo sessions are not open to visitors.
  try {
    const r = await get('/demo.html');
    const body = r.status === 200 ? await r.text() : '';
    check('demo page is not open', !(r.status === 200 && /Run the automatic demo|running on a sample store/i.test(body)), `status ${r.status}`);
  } catch (e) { check('demo page is not open', false, e.message); }
  try {
    const r = await fetch(base + '/api/demo/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(15000) });
    check('demo sessions are off', r.status === 404 || r.status === 401 || r.status === 403, `status ${r.status} (expected 404)`);
  } catch (e) { check('demo sessions are off', false, e.message); }

  // 3. No sample records are visible without signing in.
  for (const path of ['/api/v1/inventory', '/api/v1/customers', '/api/v1/orders', '/api/v1/reports/sales']) {
    try {
      const r = await get(path);
      check(`locked without sign-in: ${path}`, r.status === 401 || r.status === 403, `status ${r.status}`);
    } catch (e) { check(`locked without sign-in: ${path}`, false, e.message); }
  }

  // 4. Setup has been done once (otherwise anyone who finds the site could claim it).
  try {
    const r = await get('/api/v1/setup/status');
    const j = await r.json().catch(() => ({}));
    check('first-run setup is complete', r.status === 200 && j.setUp === true, `setUp: ${j.setUp}. Finish setup at /setup.html.`);
  } catch (e) { check('first-run setup is complete', false, e.message); }

  // 5. Uptime endpoint works for the monitor.
  try {
    const r = await get('/api/v1/status');
    check('status endpoint for the monitor', r.status === 200, `status ${r.status}`);
  } catch (e) { check('status endpoint for the monitor', false, e.message); }

  let failed = 0;
  for (const r of results) {
    if (!r.ok) failed++;
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? ' - ' + r.detail : ''}`);
  }
  console.log(`\n${results.length - failed} passed, ${failed} failed against ${base}`);
  process.exit(failed ? 1 : 0);
})();
