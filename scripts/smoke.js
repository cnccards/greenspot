// Pre-launch check. Starts the app, loads every page, checks the page scripts parse, and checks the key routes.
// Run: npm run smoke. Exits 1 if anything fails.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');

process.env.ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'smoke-admin-token';
process.env.SETTINGS_ENCRYPTION_KEY = process.env.SETTINGS_ENCRYPTION_KEY || crypto.randomBytes(32).toString('base64');
process.env.SALES_RULES_CHECK = process.env.SALES_RULES_CHECK || 'on';

const { app } = require('../server');
const PAGES = fs.readdirSync(path.join(__dirname, '..', 'public')).filter(f => f.endsWith('.html'));
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok, detail });

function scriptsOk(html) {
  const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  try { blocks.forEach(code => new vm.Script(code)); return { ok: true }; }
  catch (e) { return { ok: false, detail: e.message }; }
}

(async () => {
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const page of PAGES) {
      const r = await fetch(`${base}/${page}`);
      const html = await r.text();
      check(`page loads: ${page}`, r.status === 200, `status ${r.status}`);
      const s = scriptsOk(html);
      check(`page script parses: ${page}`, s.ok, s.detail);
    }
    const admin = { 'X-Admin-Token': process.env.ADMIN_TOKEN };
    const get = (p, h = {}) => fetch(base + p, { headers: h });

    const health = await get('/api/v1/health');
    check('health route answers', health.status === 200);
    const status = await get('/api/v1/status');
    check('public status page answers without login', status.status === 200);
    check('staff routes refuse without login', (await get('/api/v1/cash/close?storeId=1')).status === 401);
    check('delivery board refuses without login', (await get('/api/v1/delivery')).status === 401);
    check('compliance pack refuses without login', (await get('/api/v1/compliance/inspector-pack')).status === 401);
    const pack = await get('/api/v1/compliance/inspector-pack', admin);
    check('inspector pack downloads with login', pack.status === 200);
    check('inspector pack has no customer data', !/customer name|birth date/i.test(await pack.text().then(t => t.replace(/No customer names or birth dates/, ''))));
    const chain = await get('/api/v1/compliance/records/verify', admin);
    check('compliance record chain verifies', chain.status === 200 && (await chain.json()).ok === true);
  } catch (e) {
    check('smoke run finished', false, e.message);
  } finally {
    server.close();
  }
  const failed = results.filter(r => !r.ok);
  results.forEach(r => console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok || !r.detail ? '' : '  (' + r.detail + ')'}`));
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})();
