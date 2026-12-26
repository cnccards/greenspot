// Browser check: a shopper orders a pickup paid by gift card, then staff hand it over. Needs Chrome, puppeteer-core (npm i --no-save puppeteer-core), and a demo server with DEMO_MODE=on. Run: node scripts/browser-clickthrough.js
const puppeteer = require('puppeteer-core');
const BASE = process.env.GS_BASE || 'http://127.0.0.1:3994';
const SCAN = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
(async () => {
  const dl = await fetch(BASE + '/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: (process.env.DEMO_PASSWORD || 'bcheck-demo-pass') }) });
  const ck = dl.headers.get('set-cookie').split(';')[0].split('=');
  const admin = { 'X-Admin-Token': (process.env.ADMIN_TOKEN || 'bcheck-admin'), 'Content-Type': 'application/json' };
  const cookieHdr = ck.join('=');
  const card = await (await fetch(BASE + '/api/v1/gift-cards', { method: 'POST', headers: { ...admin, Cookie: cookieHdr }, body: JSON.stringify({ amount: 25, storeId: 1 }) })).json();
  console.log('card', card.code);
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
  const p = await b.newPage(); const errs = [];
  p.on('pageerror', e => errs.push('page: ' + e.message.slice(0, 120)));
  await p.setCookie({ name: ck[0], value: ck.slice(1).join('='), url: BASE });
  await p.goto(BASE + '/demo-login.html', { waitUntil: 'networkidle0' });
  await p.evaluate(async () => { const s = await (await fetch('/api/demo/sessions', { method: 'POST' })).json(); sessionStorage.setItem('gsAdminToken', s.staffToken); sessionStorage.setItem('gsCustomerToken', s.shopperToken); });
  await p.goto(BASE + '/order.html?store=1', { waitUntil: 'networkidle0' });
  await new Promise(r => setTimeout(r, 1500));
  const added = await p.evaluate(() => { try { changeQty('BD-001', 1); return 'added'; } catch (e) { return 'no changeQty: ' + e.message; } });
  await new Promise(r => setTimeout(r, 800));
  console.log('cart:', added);
  await p.evaluate(() => { const s = document.getElementById('slotSel'); return s && s.options.length; }).then(n => console.log('slots:', n));
  await p.type('#giftIn', card.code);
  // points left empty for this run
  await p.click('#placeBtn');
  await new Promise(r => setTimeout(r, 2500));
  const msg = await p.evaluate(() => (document.getElementById('orderErr') || {}).textContent || '');
  const url = p.url();
  console.log('after place: url', url, '| message:', JSON.stringify(msg.slice(0, 160)));
  // Find the order just placed for this shopper
  const mine = await (await fetch(BASE + '/api/v1/orders', { headers: { ...admin, Cookie: cookieHdr } })).json();
  const last = mine.filter(o => o.giftCardCode === card.code)[0];
  console.log('server order:', last ? { id: last.id, redeemPoints: last.redeemPoints, giftCardLast4: last.giftCardLast4, status: last.status } : 'none');
  if (last) {
    const sp = await b.newPage(); sp.on('pageerror', e => errs.push('staff: ' + e.message.slice(0, 120)));
    await sp.setCookie({ name: ck[0], value: ck.slice(1).join('='), url: BASE });
    await sp.goto(BASE + '/demo-login.html', { waitUntil: 'networkidle0' });
    await sp.evaluate(async t => { sessionStorage.setItem('gsAdminToken', t); }, (process.env.ADMIN_TOKEN || 'bcheck-admin'));
    await sp.goto(BASE + '/app.html', { waitUntil: 'networkidle0' });
    let found = false;
    for (const v of ['pickup', 'register']) {
      await sp.evaluate(v => { try { go(v); } catch (e) {} }, v);
      await new Promise(r => setTimeout(r, 900));
      const has = await sp.evaluate(id => !!document.getElementById('id-' + id) || !!document.querySelector(`[onclick="markArrived(${id})"]`), last.spotNumber);
      if (has) { found = v; break; }
    }
    console.log('staff view with the pickup:', found || 'not found');
    if (found) {
      await sp.evaluate(spot => { const b = document.querySelector(`[onclick="markArrived(${spot})"]`); b && b.click(); }, last.spotNumber);
      await new Promise(r => setTimeout(r, 1500));
      console.log('buttons after arrival:', await sp.evaluate(() => [...document.querySelectorAll('#queue button, #queue textarea')].map(b => (b.tagName + ' ' + (b.getAttribute('onclick') || b.id) + ' ' + b.textContent.trim().slice(0, 30)))));
      await sp.evaluate((id, scan) => { const el = document.getElementById('id-' + id); if (el) el.value = scan; }, last.id, SCAN);
      await sp.evaluate(id => { const b = [...document.querySelectorAll('button')].find(x => x.getAttribute('onclick') === 'fulfil(' + id + ')'); b && b.click(); }, last.id);
      await new Promise(r => setTimeout(r, 2500));
      for (let k = 0; k < 3; k++) {
        const open = await sp.evaluate(() => !!document.querySelector('[role=dialog] #askInput'));
        if (!open) break;
        await sp.evaluate(() => { document.querySelector('[role=dialog] form').requestSubmit(); });
        await new Promise(r => setTimeout(r, 1500));
      }
      console.log('open dialog:', await sp.evaluate(() => [...document.querySelectorAll('[role=dialog]')].map(d => d.innerText.trim().slice(0, 160))));
      console.log('toast/page after click:', await sp.evaluate(() => [...document.querySelectorAll('.toast, [role=alert], #toast')].map(e => e.textContent.trim()).join(' | ').slice(0, 300)));
      const after = await (await fetch(BASE + '/api/v1/orders', { headers: { ...admin, Cookie: cookieHdr } })).json();
      const o = after.find(x => x.id === last.id);
      console.log('after handover: status', o.status, 'paid by', o.paymentMethod, 'discount', o.discount, 'redeemed', o.loyaltyPointsRedeemed);
      const cards = await (await fetch(BASE + '/api/v1/gift-cards/' + card.code, { headers: { ...admin, Cookie: cookieHdr } })).json();
      console.log('card balance', cards.balance);
    }
  }
  console.log('page errors:', errs.join(' | ') || 'none');
  await b.close();
})();
