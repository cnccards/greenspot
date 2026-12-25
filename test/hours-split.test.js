const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { parseHoursText, hoursToText, isOpenAt, pickupSlots, validPickup, hasHours } = require('../lib/hours');
const { normalizeSplits, resolveRest, splitMatchesTotal, cashPortion } = require('../lib/split');
const { expectedCash } = require('../lib/cash-close');

process.env.ADMIN_TOKEN = 'test-admin-token';
process.env.DEMO_PASSWORD = 'test-demo-password-not-real';
process.env.FILE_STORE = 'off';
process.env.SALES_RULES_CHECK = 'off';
process.env.SETTINGS_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const MI = 'America/Detroit';
const ID_CARD = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSMITH\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
const WEEK = 'Sun 10:00-18:00\nMon 09:00-21:00\nTue 09:00-21:00\nWed 09:00-21:00\nThu 09:00-21:00\nFri 09:00-21:00\nSat 10:00-20:00';

// ---------- store hours (pure) ----------
test('hours are read one line per day, with clear errors', () => {
  const ok = parseHoursText(WEEK);
  assert.ok(ok.hours && ok.hours.length === 7);
  assert.strictEqual(ok.hours[1].open, '09:00');
  assert.strictEqual(hoursToText(ok.hours).split('\n')[0], 'Sun 10:00-18:00');
  assert.ok(parseHoursText('Mon 9-21').error, 'times need the HH:MM form');
  assert.ok(parseHoursText('Mon 22:00-02:00').error, 'overnight hours are refused for now');
  assert.ok(parseHoursText('Mon 09:00-21:00\nMon closed').error, 'a day can only be listed once');
  assert.ok(parseHoursText('Funday 09:00-21:00').error);
  assert.strictEqual(hasHours(parseHoursText('Sun closed').hours), false);
});

test('open and closed are judged in the store\'s own time zone', () => {
  const { hours } = parseHoursText(WEEK);
  // Monday 23 Dec is not used here: 2026-12-21 is a Monday. In December Michigan is UTC-5.
  assert.strictEqual(isOpenAt(hours, new Date('2026-12-21T19:00:00Z'), MI), true, '2pm Monday in Michigan');
  assert.strictEqual(isOpenAt(hours, new Date('2026-12-21T13:00:00Z'), MI), false, '8am Monday in Michigan');
  assert.strictEqual(isOpenAt(hours, new Date('2026-12-22T02:00:00Z'), MI), false, '9pm Monday is already closed');
  assert.strictEqual(isOpenAt(null, new Date('2026-12-21T13:00:00Z'), MI), true, 'no hours set means no limit');
});

test('pickup slots start 30 minutes out, every 30 minutes, only while open', () => {
  const { hours } = parseHoursText(WEEK);
  const now = new Date('2026-12-23T15:00:00Z'); // Wednesday 10:00 in Michigan
  const slots = pickupSlots(hours, MI, now);
  assert.strictEqual(slots[0].at, '2026-12-23T15:30:00.000Z');
  assert.ok(slots.every(s => isOpenAt(hours, new Date(s.at), MI)), 'every slot is inside opening hours');
  assert.ok(slots.every(s => new Date(s.at).getUTCMinutes() % 30 === 0), 'every slot sits on a half hour');
  assert.ok(slots.length > 0 && slots.length <= 7 * 24 * 2);
  assert.deepStrictEqual(pickupSlots(null, MI, now), [], 'no hours means no slots list');
});

test('a pickup time must be one of the slots', () => {
  const { hours } = parseHoursText(WEEK);
  const now = new Date('2026-12-23T15:00:00Z');
  assert.strictEqual(validPickup(hours, MI, '2026-12-23T16:00:00Z', now), null);
  assert.ok(validPickup(hours, MI, '2026-12-23T15:10:00Z', now), 'too soon');
  assert.ok(validPickup(hours, MI, '2026-12-23T12:00:00Z', now), 'before the store opens (7am)');
  assert.ok(validPickup(hours, MI, 'not a time', now));
  assert.strictEqual(validPickup(null, MI, '2026-12-23T12:00:00Z', now), null, 'no hours set means any time is fine');
});

// ---------- split payments (pure) ----------
test('split parts need two methods, valid amounts, and approval codes for card or bank', () => {
  const good = normalizeSplits([{ method: 'cash', amount: 10 }, { method: 'pin_debit', amount: 25.5, approvalCode: 'ab12cd' }]);
  assert.ok(good.parts);
  assert.strictEqual(good.parts[1].approvalCode, 'AB12CD');
  assert.ok(normalizeSplits([{ method: 'cash', amount: 10 }]).error, 'one part is not a split');
  assert.ok(normalizeSplits([{ method: 'cash', amount: 10 }, { method: 'cash', amount: 5 }]).error, 'no method twice');
  assert.ok(normalizeSplits([{ method: 'cash', amount: 0 }, { method: 'ach', amount: 5, approvalCode: 'XYZ123' }]).error);
  assert.ok(normalizeSplits([{ method: 'cash', amount: 10 }, { method: 'pin_debit', amount: 5 }]).error, 'card part needs a code');
  assert.ok(normalizeSplits([{ method: 'bitcoin', amount: 10 }, { method: 'cash', amount: 5 }]).error);
});

test('one part can take the rest of the total', () => {
  const n = normalizeSplits([{ method: 'cash', amount: 'rest' }, { method: 'pin_debit', amount: 10, approvalCode: 'AB12CD' }]);
  assert.ok(n.parts);
  const filled = resolveRest(n.parts, 16.67);
  assert.strictEqual(filled.parts[0].amount, 6.67);
  assert.strictEqual(filled.parts[1].amount, 10);
  assert.strictEqual(splitMatchesTotal(filled.parts, 16.67), null);
  assert.ok(resolveRest(n.parts, 9).error, 'the card part is more than the total');
  assert.ok(normalizeSplits([{ method: 'cash', amount: 'rest' }, { method: 'ach', amount: 'rest', approvalCode: 'XYZ123' }]).error, 'only one rest part');
});

test('split parts must add up to the total to the cent', () => {
  const parts = [{ method: 'cash', amount: 10 }, { method: 'pin_debit', amount: 25.5 }];
  assert.strictEqual(splitMatchesTotal(parts, 35.5), null);
  assert.ok(splitMatchesTotal(parts, 35.51));
});

test('only the cash part of a split sale counts in the drawer', () => {
  const order = { status: 'completed', paymentMethod: 'split', total: 35.5, payment: { splits: [{ method: 'cash', amount: 10 }, { method: 'pin_debit', amount: 25.5 }] } };
  assert.strictEqual(cashPortion(order), 10);
  assert.strictEqual(cashPortion({ status: 'completed', paymentMethod: 'cash', total: 12 }), 12);
  assert.strictEqual(cashPortion({ status: 'completed', paymentMethod: 'pin_debit', total: 12 }), 0);
  assert.strictEqual(cashPortion({ ...order, status: 'voided' }), 0, 'voided sales do not count');
  const day = '2026-12-23';
  const sales = [{ ...order, storeId: 1, createdAt: `${day}T15:00:00Z` }, { status: 'completed', storeId: 1, paymentMethod: 'cash', total: 4, createdAt: `${day}T16:00:00Z` }];
  assert.deepStrictEqual(expectedCash(sales, 1, day), { expected: 14, salesCount: 2 });
});

// ---------- over HTTP ----------
let server, base;
before(async () => {
  const { app } = require('../server');
  await new Promise(resolve => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
after(() => new Promise(resolve => server.close(resolve)));
const admin = { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' };
const call = async (m, p, b, headers = admin) => {
  const r = await fetch(base + p, { method: m, headers, body: b === undefined ? undefined : JSON.stringify(b) });
  const text = await r.text();
  let body = null; try { body = JSON.parse(text); } catch (e) { body = null; }
  return { status: r.status, text, body };
};

test('store hours can be set and read back, and cleared', async () => {
  const set = await call('PUT', '/api/v1/stores/1/hours', { text: WEEK });
  assert.strictEqual(set.status, 200);
  assert.strictEqual(set.body.timezone, MI);
  const read = await call('GET', '/api/v1/stores/1/hours');
  assert.ok(read.body.text.includes('Mon 09:00-21:00'));
  assert.strictEqual((await call('PUT', '/api/v1/stores/1/hours', { text: 'Mon 22:00-02:00' })).status, 400);
  assert.strictEqual((await call('PUT', '/api/v1/stores/1/hours', { text: WEEK, timezone: 'Nowhere/Land' })).status, 400);
  const publicMenu = await (await fetch(base + '/api/v1/public/stores/1/menu')).json();
  assert.ok(publicMenu.store.hours.includes('Mon 09:00-21:00'), 'shoppers see the hours');
  const slots = await (await fetch(base + '/api/v1/public/stores/1/pickup-slots')).json();
  assert.ok(slots.slots.length > 0);
  assert.strictEqual(slots.timezone, MI);
  await call('PUT', '/api/v1/stores/1/hours', { text: '' });
  const cleared = await (await fetch(base + '/api/v1/public/stores/1/pickup-slots')).json();
  assert.deepStrictEqual(cleared.slots, []);
});

test('a split sale takes stock only when the parts match, and the drawer counts only the cash part', async () => {
  await call('PUT', '/api/v1/stores/1/payment-provider', { provider: 'terminal' });
  const stockBefore = (await call('GET', '/api/v1/inventory?storeId=1')).body.find(i => i.sku === 'OG-002').quantity;
  const today = require('../lib/storeday').storeToday();
  const drawerBefore = (await call('GET', `/api/v1/cash/close?date=${today}`)).body.expected;

  const wrong = await call('POST', '/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'OG-002', grams: 7 }], splits: [{ method: 'cash', amount: 1 }, { method: 'pin_debit', amount: 1, approvalCode: 'AB12CD' }] });
  assert.strictEqual(wrong.status, 400);
  const totalMatch = wrong.body.error.match(/totals \$(\d+\.\d{2})/);
  assert.ok(totalMatch, 'the refusal says what the sale totals');
  const total = Number(totalMatch[1]);
  assert.strictEqual((await call('GET', '/api/v1/inventory?storeId=1')).body.find(i => i.sku === 'OG-002').quantity, stockBefore, 'no stock taken on a refused split');

  const card = Math.round(total / 2 * 100) / 100;
  const cash = Math.round((total - card) * 100) / 100;
  const sale = await call('POST', '/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'OG-002', grams: 7 }], splits: [{ method: 'cash', amount: 'rest' }, { method: 'pin_debit', amount: card, approvalCode: 'AB12CD' }] });
  assert.strictEqual(sale.status, 200, sale.text);
  assert.strictEqual(sale.body.paymentMethod, 'split');
  assert.strictEqual(sale.body.payment.splits.length, 2);
  assert.strictEqual((await call('GET', '/api/v1/inventory?storeId=1')).body.find(i => i.sku === 'OG-002').quantity, stockBefore - 7);

  const receipt = await fetch(base + `/api/v1/orders/${sale.body.id}/receipt`, { headers: admin });
  assert.ok((await receipt.text()).includes('Debit (PIN)'));

  const drawerAfter = (await call('GET', `/api/v1/cash/close?date=${today}`)).body.expected;
  assert.ok(Math.abs((drawerAfter - drawerBefore) - cash) < 0.005, 'only the cash part went in the drawer');
});

test('a pickup time reads in the store\'s time zone', () => {
  const { formatPickup } = require('../lib/hours');
  assert.strictEqual(formatPickup('2026-12-23T15:30:00Z', MI), 'Wed 10:30 AM');
});

test('a card terminal store still takes cash', () => {
  const { providerAllows } = require('../lib/payments');
  assert.strictEqual(providerAllows({ paymentProvider: 'terminal' }, 'cash'), true);
  assert.strictEqual(providerAllows({ paymentProvider: 'terminal' }, 'pin_debit'), true);
});

test('a full pickup slot drops off the list, and a time in a full slot is refused', () => {
  const { hours } = parseHoursText(WEEK);
  const now = new Date('2026-12-23T15:00:00Z');
  const first = pickupSlots(hours, MI, now)[0].at;
  const opts = { capacity: 2, taken: { [first]: 2 } };
  assert.ok(!pickupSlots(hours, MI, now, opts).some(s => s.at === first), 'full slot is gone');
  assert.ok(pickupSlots(hours, MI, now, { capacity: 2, taken: { [first]: 1 } }).some(s => s.at === first), 'one booked still has room');
  assert.ok(validPickup(hours, MI, first, now, opts), 'a full slot cannot be booked');
  assert.strictEqual(validPickup(hours, MI, first, now, { capacity: 2, taken: {} }), null);
});

test('cash received gives the change, and a split cash part can record it too', () => {
  const n = normalizeSplits([{ method: 'cash', amount: 'rest', tendered: 50 }, { method: 'ach', amount: 10, approvalCode: 'XYZ123' }]);
  assert.ok(n.parts);
  assert.strictEqual(n.parts[0].tendered, 50);
  assert.ok(normalizeSplits([{ method: 'cash', amount: 'rest', tendered: 0 }, { method: 'ach', amount: 10, approvalCode: 'XYZ123' }]).error);
});

test('a split sale\'s revenue is spread across the methods it used', () => {
  const { methodShares } = require('../lib/split');
  const sale = { paymentMethod: 'split', total: 30, payment: { splits: [{ method: 'cash', amount: 10 }, { method: 'pin_debit', amount: 20 }] } };
  assert.deepStrictEqual(methodShares(sale, 30).map(x => [x.method, x.amount]), [['cash', 10], ['pin_debit', 20]]);
  assert.deepStrictEqual(methodShares({ paymentMethod: 'cash' }, 12), [{ method: 'cash', amount: 12 }]);
});

test('cash change and pickup limits work over HTTP', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const cashShort = await call('POST', '/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'OG-002', grams: 3.5 }], paymentMethod: 'cash', cashTendered: 1 });
  assert.strictEqual(cashShort.status, 400);
  const total = Number((cashShort.body.error.match(/total \(\$(\d+\.\d{2})\)/) || [])[1]);
  assert.ok(total > 0, 'refusal says the total');
  const paid = await call('POST', '/api/v1/checkout', { idScan: ID_CARD, items: [{ sku: 'OG-002', grams: 3.5 }], paymentMethod: 'cash', cashTendered: total + 5 });
  assert.strictEqual(paid.status, 200, paid.text);
  assert.strictEqual(paid.body.change, 5);
  assert.strictEqual(paid.body.cashTendered, Math.round((total + 5) * 100) / 100);
  assert.ok(today.length === 10);

  assert.strictEqual((await call('PUT', '/api/v1/stores/1/hours', { text: WEEK, capacityPerSlot: 0 })).status, 400);
  const set = await call('PUT', '/api/v1/stores/1/hours', { text: WEEK, capacityPerSlot: 2 });
  assert.strictEqual(set.body.capacityPerSlot, 2);
  assert.strictEqual((await call('GET', '/api/v1/stores/1/hours')).body.capacityPerSlot, 2);
  await call('PUT', '/api/v1/stores/1/hours', { text: WEEK, capacityPerSlot: null });
  assert.strictEqual((await call('GET', '/api/v1/stores/1/hours')).body.capacityPerSlot, null);
});

test('an online pickup needs a listed time, a full slot is refused, and a cancelled booking frees it', async () => {
  await call('PUT', '/api/v1/store', { name: 'Test Store', state: 'MI' });
  const ALL_DAY = 'Sun 00:00-23:59\nMon 00:00-23:59\nTue 00:00-23:59\nWed 00:00-23:59\nThu 00:00-23:59\nFri 00:00-23:59\nSat 00:00-23:59';
  assert.strictEqual((await call('PUT', '/api/v1/stores/1/hours', { text: ALL_DAY, capacityPerSlot: 1 })).status, 200);
  const shopper = async () => {
    const acc = { name: 'Shopper', email: `slot-${Math.random().toString(36).slice(2)}@example.com`, phone: '555-0100', password: 'correct horse battery', ageConfirmed: true };
    const reg = await call('POST', '/api/account/register', acc, { 'Content-Type': 'application/json' });
    assert.strictEqual(reg.status, 201);
    return { Authorization: 'Bearer ' + reg.body.token, 'Content-Type': 'application/json' };
  };
  const slots = (await (await fetch(base + '/api/v1/public/stores/1/pickup-slots')).json()).slots;
  const pick = slots[0].at;
  const a = await shopper(), b = await shopper();

  const noTime = await call('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 1 }], storeId: 1 }, a);
  assert.strictEqual(noTime.status, 409, 'a store with hours needs a time from the list');
  const offList = await call('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 1 }], storeId: 1, pickupTime: '2001-01-01T00:00:00Z' }, a);
  assert.strictEqual(offList.status, 409);

  const first = await call('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 1 }], storeId: 1, pickupTime: pick }, a);
  assert.strictEqual(first.status, 201, first.text);
  assert.strictEqual(first.body.pickupAt, new Date(pick).toISOString());
  assert.ok(first.body.pickupLabel, 'the label is shown to staff');

  const full = await call('POST', '/api/account/orders', { items: [{ sku: 'OG-002', qty: 1 }], storeId: 1, pickupTime: pick }, b);
  assert.strictEqual(full.status, 409, 'the slot is full at one pickup');
  const after = (await (await fetch(base + '/api/v1/public/stores/1/pickup-slots')).json()).slots;
  assert.ok(!after.some(s => s.at === pick), 'the full slot is off the list');

  const cancel = await call('POST', `/api/account/orders/${first.body.id}/cancel`, {}, a);
  assert.strictEqual(cancel.status, 200, cancel.text);
  const freed = await (await fetch(base + '/api/v1/public/stores/1/pickup-slots')).json();
  assert.ok(freed.slots.some(s => s.at === pick), 'a cancelled booking frees the slot');
  await call('PUT', '/api/v1/stores/1/hours', { text: '' });
});

test('the payment report counts a split sale under each method it used', () => {
  const { groupedSales } = require('../lib/reports');
  const orders = [
    { id: 1, status: 'completed', createdAt: '2026-12-23T15:00:00Z', items: [{ strain: 'A', grams: 7, price: 30 }], subtotal: 30, discount: 0, total: 30, paymentMethod: 'split', payment: { splits: [{ method: 'cash', amount: 10 }, { method: 'pin_debit', amount: 20 }] } },
    { id: 2, status: 'completed', createdAt: '2026-12-23T16:00:00Z', items: [{ strain: 'A', grams: 3.5, price: 10 }], subtotal: 10, discount: 0, total: 10, paymentMethod: 'cash' },
  ];
  const rep = groupedSales(orders, { by: 'payment' });
  const byName = Object.fromEntries(rep.rows.map(r => [r.group, r]));
  assert.strictEqual(byName.cash.sales, 2, 'cash appears on the split and the cash sale');
  assert.strictEqual(byName.pin_debit.sales, 1);
  assert.strictEqual(byName.cash.revenue, 20);
  assert.strictEqual(byName.pin_debit.revenue, 20);
  assert.strictEqual(rep.total, 40, 'the total is not double counted');
});

test('a dated closure such as a holiday closes that day, and the rest of the week is unchanged', () => {
  const { hours } = parseHoursText(WEEK + '\n2026-12-25 closed');
  assert.ok(hours.some(h => h.date === '2026-12-25'));
  assert.strictEqual(isOpenAt(hours, new Date('2026-12-25T16:00:00Z'), MI), false, 'closed on the 25th, 11am in Michigan');
  assert.strictEqual(isOpenAt(hours, new Date('2026-12-26T16:00:00Z'), MI), true, 'open the day after');
  assert.ok(!pickupSlots(hours, MI, new Date('2026-12-24T15:00:00Z')).some(s => require('../lib/hours').dateKey(new Date(s.at), MI) === '2026-12-25'), 'no pickup slots on the closed day, in Michigan time');
  assert.strictEqual(hoursToText(hours).split('\n').slice(-1)[0], '2026-12-25 closed');
  assert.ok(parseHoursText('2026-12-25 open').error, 'only closed works for a date');
  assert.ok(parseHoursText('2026-12-25 closed\n2026-12-25 closed').error, 'no date twice');
});
