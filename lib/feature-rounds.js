// Thirty-five looks at one store's day. Pure: the server passes the lists, this file decides what needs a person.

const DAY = 86400000;
const money = n => '$' + Number(n || 0).toFixed(2);
const round = ({ id, title, status, detail, where }) => ({ id, title, status, detail, where });

function minutesOld(iso, now) {
  if (!iso) return null;
  const ms = now - new Date(iso);
  return Number.isFinite(ms) ? Math.round(ms / 60000) : null;
}

function isEdible(lot) {
  return /edible|gummy|gummies/i.test(`${lot.category || ''} ${lot.strain || ''}`);
}

function openPickup(o) {
  return !!o.spotNumber && !['completed', 'fulfilled', 'cancelled', 'voided'].includes(o.status);
}

function loyaltyTier(points) {
  const n = Number(points) || 0;
  if (n >= 500) return { name: 'Gold', points: n, next: null, toNext: 0 };
  if (n >= 100) return { name: 'Silver', points: n, next: 'Gold', toNext: 500 - n };
  return { name: 'Member', points: n, next: 'Silver', toNext: Math.max(0, 100 - n) };
}

function quoteDelivery({ subtotal = 0, miles = 0, minimum = 0, baseFee = 0, perMile = 0, freeOver = null } = {}) {
  const sub = Number(subtotal) || 0;
  const mi = Number(miles);
  if (!Number.isFinite(mi) || mi < 0 || mi > 100) return { ok: false, error: 'Enter miles between 0 and 100.' };
  const min = Number(minimum) || 0;
  if (min && sub < min) return { ok: false, error: `Delivery starts at ${money(min)}. This order is ${money(sub)}.` };
  let fee = Math.round((Number(baseFee || 0) + mi * Number(perMile || 0)) * 100) / 100;
  if (fee < 0) fee = 0;
  if (freeOver != null && freeOver !== '' && sub >= Number(freeOver)) fee = 0;
  return { ok: true, miles: mi, fee, total: Math.round((sub + fee) * 100) / 100 };
}

function suggestNext(customer, lots) {
  const bought = new Set((customer && customer.pastPurchases) || []);
  const sellable = (lots || []).filter(l => l.labResult === 'Pass' && Number(l.quantity) > 0 && Number(l.price) > 0);
  const fresh = sellable.find(l => l.strain && !bought.has(l.strain));
  if (fresh) return { strain: fresh.strain, sku: fresh.sku, reason: 'In stock, and they have not bought it here.' };
  const again = sellable.find(l => l.strain && bought.has(l.strain));
  if (again) return { strain: again.strain, sku: again.sku, reason: 'They have bought this before, and it is on the shelf.' };
  return null;
}

function buildRounds({
  lots = [],
  orders = [],
  customers = [],
  discounts = [],
  returns = [],
  specials = [],
  wholesale = [],
  closes = [],
  stores = [],
  now = new Date(),
  today = '',
  lowGrams = 28,
  lowEach = 10,
} = {}) {
  const eachLow = lot => (isEdible(lot) ? Number(lot.quantity) < lowEach : Number(lot.quantity) < lowGrams);
  const low = lots.filter(eachLow);
  const holds = lots.filter(l => l.labResult && l.labResult !== 'Pass');
  const failed = lots.filter(l => l.labResult === 'Fail' || l.labResult === 'Failed');
  const waiting = orders.filter(openPickup);
  const late = waiting.filter(o => (minutesOld(o.arrivedAt || o.createdAt, now) || 0) >= 20 && (o.arrived || o.status === 'arrived'));
  const unparked = waiting.filter(o => o.pickupType === 'curbside' && !o.parkingSpot);
  const out = orders.filter(o => o.fulfilment === 'delivery' && o.status === 'out_for_delivery');
  const noDriver = out.filter(o => !o.driver);
  const fat = orders.filter(o => o.fulfilment === 'delivery' && !['completed', 'cancelled', 'voided'].includes(o.status) && Number(o.total) > 3000);
  const spots = new Map();
  waiting.forEach(o => {
    if (!o.parkingSpot) return;
    const key = `${o.storeId || ''}:${o.parkingSpot}`;
    spots.set(key, (spots.get(key) || 0) + 1);
  });
  const clashes = [...spots.values()].filter(n => n > 1).length;
  const oldest = waiting.reduce((m, o) => {
    const age = minutesOld(o.createdAt, now);
    return age != null && age > m ? age : m;
  }, 0);
  const redeem = customers.filter(c => (Number(c.loyaltyPoints) || 0) >= 100);
  const almost = customers.filter(c => {
    const p = Number(c.loyaltyPoints) || 0;
    return p >= 80 && p < 100;
  });
  const idle = customers.filter(c => (Number(c.loyaltyPoints) || 0) >= 100 && c.lastVisit && (now - new Date(c.lastVisit)) > 60 * DAY);
  const dupes = duplicateCount(customers);
  const lapsed30 = customers.filter(c => c.lastVisit && (now - new Date(c.lastVisit)) > 30 * DAY).length;
  const lapsed60 = customers.filter(c => c.lastVisit && (now - new Date(c.lastVisit)) > 60 * DAY).length;
  const never = customers.filter(c => !c.lastVisit).length;
  const opted = customers.filter(c => c.marketingOptIn === true).length;
  const repeat = customers.filter(c => (c.pastPurchases || []).length >= 2).length;
  const ending = discounts.filter(d => d.active && d.endDate && today && d.endDate >= today && d.endDate <= addDays(today, 2));
  const quiet = lots.filter(l => !orders.some(o => o.status === 'completed' && (o.items || []).some(i => i.sku === l.sku)));
  const moving = lots.filter(l => orders.some(o => o.status === 'completed' && (o.items || []).some(i => i.sku === l.sku) && eachLow(l) && l.labResult === 'Pass'));
  const noMg = lots.filter(l => isEdible(l) && !(Number(l.mgPerPiece) > 0));
  const noThc = lots.filter(l => !isEdible(l) && (l.thc == null || l.thc === '') && l.labResult === 'Pass');
  const hidden = lots.filter(l => l.onMenu === false && l.labResult === 'Pass' && Number(l.quantity) > 0);
  const free = lots.filter(l => l.labResult === 'Pass' && !(Number(l.price) > 0) && Number(l.quantity) > 0);
  const noHours = stores.filter(s => !s.hours || (typeof s.hours === 'object' && !Object.keys(s.hours).length));
  const noState = stores.filter(s => !s.state);
  const counted = new Set(closes.filter(c => c.date === today).map(c => c.storeId));
  const uncounted = stores.filter(s => !counted.has(s.id));
  const cardWaiting = returns.filter(r => r.refundMethod === 'card' && !r.cardRefundDone);
  const voids = orders.filter(o => o.status === 'voided' && (o.day === today || (o.voidedAt || '').slice(0, 10) === today));
  const doneToday = orders.filter(o => o.status === 'completed' && o.day === today);
  const cashN = doneToday.filter(o => o.paymentMethod === 'cash').length;
  const proposed = specials.filter(s => s.status === 'proposed');
  const asked = wholesale.filter(w => w.status === 'requested');

  const optRate = customers.length ? Math.round((opted / customers.length) * 100) : null;

  return [
    round({ id: 'low_stock', title: 'Lots running low', where: 'inventory', ...flag(low.length, `${low.length} lot${low.length === 1 ? '' : 's'} under the line.`, 'Shelves are above the low-stock line.') }),
    round({ id: 'lab_hold', title: 'Lots not cleared to sell', where: 'inventory', ...flag(holds.length, `${holds.length} lot${holds.length === 1 ? '' : 's'} still waiting on a lab pass.`, 'Every lot on hand has passed.') }),
    round({ id: 'failed_lab', title: 'Failed lab results', where: 'inventory', ...flag(failed.length, failed.map(l => l.strain).filter(Boolean).slice(0, 3).join(', ') || `${failed.length} failed.`, 'No failed lot is sitting in stock.', 'act') }),
    round({ id: 'waiting_pickups', title: 'Pickup queue', where: 'pickup', ...flag(waiting.length, `${waiting.length} order${waiting.length === 1 ? '' : 's'} still open.`, 'The pickup queue is empty.', 'look') }),
    round({ id: 'late_pickups', title: 'Customers who have been here a while', where: 'pickup', ...flag(late.length, `${late.length} arrival${late.length === 1 ? '' : 's'} waiting 20 minutes or more.`, 'Nobody who has arrived has been waiting that long.') }),
    round({ id: 'unparked', title: 'Curbside without a spot', where: 'pickup', ...flag(unparked.length, `${unparked.length} curbside order${unparked.length === 1 ? '' : 's'} have not tapped a spot.`, 'Every curbside order has a spot, or none are waiting.') }),
    round({ id: 'open_deliveries', title: 'Deliveries still out', where: 'delivery', ...flag(out.length, `${out.length} run${out.length === 1 ? '' : 's'} have not been handed over.`, 'No delivery is out right now.', 'look') }),
    round({ id: 'driver_missing', title: 'A run with no driver name', where: 'delivery', ...flag(noDriver.length, 'A delivery is out without a driver name on it.', 'Every open run names its driver.', 'act') }),
    round({ id: 'delivery_value', title: 'Delivery over the value cap', where: 'delivery', ...flag(fat.length, `${fat.length} open delivery order${fat.length === 1 ? '' : 's'} over $3,000.`, 'No open delivery is over the $3,000 cap.', 'act') }),
    round({ id: 'spot_clash', title: 'Two orders on one spot', where: 'pickup', ...flag(clashes, `${clashes} spot${clashes === 1 ? '' : 's'} claimed twice.`, 'No two open orders share a parking spot.', 'act') }),
    round({ id: 'oldest_pickup', title: 'Oldest open pickup', where: 'pickup', status: oldest >= 45 ? 'look' : 'clear', detail: waiting.length ? `The oldest open pickup is ${oldest} minutes old.` : 'No open pickup.' }),
    round({ id: 'redeem_ready', title: 'Members who can use points', where: 'loyalty', status: 'clear', detail: redeem.length ? `${redeem.length} member${redeem.length === 1 ? '' : 's'} have at least 100 points.` : 'Nobody has 100 points yet.' }),
    round({ id: 'almost_redeem', title: 'Close to a reward', where: 'loyalty', status: 'clear', detail: almost.length ? `${almost.length} member${almost.length === 1 ? '' : 's'} are between 80 and 99 points.` : 'Nobody is just short of 100 points.' }),
    round({ id: 'points_idle', title: 'Points sitting unused', where: 'loyalty', ...flag(idle.length, `${idle.length} member${idle.length === 1 ? '' : 's'} have 100 or more points and have not visited in 60 days.`, 'No large balance has gone quiet.', 'look') }),
    round({ id: 'duplicates', title: 'Possible duplicate customers', where: 'customers', ...flag(dupes, `${dupes} group${dupes === 1 ? '' : 's'} share a phone or a name.`, 'No duplicate phone or name groups.') }),
    round({ id: 'lapsed_30', title: 'Not back in 30 days', where: 'customers', status: 'clear', detail: `${lapsed30} customer${lapsed30 === 1 ? '' : 's'} last visited more than 30 days ago.` }),
    round({ id: 'lapsed_60', title: 'Not back in 60 days', where: 'customers', ...flag(lapsed60, `${lapsed60} customer${lapsed60 === 1 ? '' : 's'} have been gone 60 days.`, 'Nobody on file has been gone 60 days.', 'look') }),
    round({ id: 'never_visited', title: 'Signed up, never visited', where: 'customers', status: 'clear', detail: never ? `${never} record${never === 1 ? '' : 's'} have no visit yet.` : 'Every customer record has a visit.' }),
    round({ id: 'opt_in', title: 'Marketing opt-in', where: 'customers', status: optRate != null && optRate < 20 && customers.length >= 5 ? 'look' : 'clear', detail: optRate == null ? 'No customers on file.' : `${optRate}% of customers opted in to messages.` }),
    round({ id: 'repeat_buyers', title: 'People who bought twice', where: 'customers', status: 'clear', detail: `${repeat} customer${repeat === 1 ? '' : 's'} have two or more products on their history.` }),
    round({ id: 'discounts_ending', title: 'Deals ending in two days', where: 'discounts', ...flag(ending.length, ending.map(d => d.name).filter(Boolean).slice(0, 3).join(', ') || `${ending.length} deal${ending.length === 1 ? '' : 's'} end soon.`, 'No active deal ends in the next two days.', 'look') }),
    round({ id: 'reorder_now', title: 'Fast sellers that are low', where: 'inventory', ...flag(moving.length, `${moving.length} passed lot${moving.length === 1 ? '' : 's'} have sold and are now low.`, 'Nothing that has sold is under the low-stock line.') }),
    round({ id: 'no_sales', title: 'Lots with no completed sale', where: 'inventory', status: 'clear', detail: quiet.length ? `${quiet.length} lot${quiet.length === 1 ? '' : 's'} have never been on a completed sale.` : 'Every lot has been on a completed sale.' }),
    round({ id: 'missing_mg', title: 'Edibles missing milligrams', where: 'inventory', ...flag(noMg.length, `${noMg.length} edible lot${noMg.length === 1 ? '' : 's'} have no milligrams per piece.`, 'Edible lots have a milligram amount.', 'act') }),
    round({ id: 'missing_thc', title: 'Flower missing THC', where: 'inventory', ...flag(noThc.length, `${noThc.length} passed lot${noThc.length === 1 ? '' : 's'} have no THC percent.`, 'Passed flower lots have a THC percent.', 'look') }),
    round({ id: 'off_menu', title: 'Passed stock hidden from the menu', where: 'inventory', status: 'clear', detail: hidden.length ? `${hidden.length} passed lot${hidden.length === 1 ? '' : 's'} are marked off the menu.` : 'Passed stock with quantity is not hidden from the menu.' }),
    round({ id: 'zero_price', title: 'Sellable lots with no price', where: 'inventory', ...flag(free.length, `${free.length} passed lot${free.length === 1 ? '' : 's'} have no price.`, 'Every passed lot with stock has a price.', 'act') }),
    round({ id: 'no_hours', title: 'Stores without hours', where: 'settings', ...flag(noHours.length, noHours.map(s => s.name).filter(Boolean).slice(0, 2).join(', ') || `${noHours.length} store${noHours.length === 1 ? '' : 's'} have no hours.`, 'Every store has hours set.') }),
    round({ id: 'no_state', title: 'Stores without a state', where: 'settings', ...flag(noState.length, 'Tax and age rules need a state on the store.', 'Every store has a state.', 'act') }),
    round({ id: 'drawer', title: "Today's drawer count", where: 'cash', ...flag(uncounted.length && doneToday.length ? uncounted.length : 0, 'Sales are in, and the drawer has not been counted.', doneToday.length ? 'The drawer for today is counted.' : 'No completed sales yet, so the count can wait.', 'look') }),
    round({ id: 'card_refunds', title: 'Card refunds not recorded', where: 'register', ...flag(cardWaiting.length, `${cardWaiting.length} card refund${cardWaiting.length === 1 ? '' : 's'} still need the terminal approval code.`, 'No card refund is waiting on an approval code.') }),
    round({ id: 'voids_today', title: 'Voids today', where: 'register', status: 'clear', detail: voids.length ? `${voids.length} sale${voids.length === 1 ? '' : 's'} voided today. Stock should be back on those lots.` : 'No void today.' }),
    round({ id: 'cash_heavy', title: 'Cash share of sales', where: 'reports', status: doneToday.length >= 5 && cashN / doneToday.length >= 0.85 ? 'look' : 'clear', detail: doneToday.length ? `${cashN} of ${doneToday.length} completed sales today are cash.` : 'No completed sales today.' }),
    round({ id: 'specials_waiting', title: 'Grower specials waiting', where: 'deals', ...flag(proposed.length, `${proposed.length} grower special${proposed.length === 1 ? '' : 's'} still need a yes or a no.`, 'No grower special is waiting on the store.', 'look') }),
    round({ id: 'wholesale_waiting', title: 'Wholesale requests waiting', where: 'inventory', ...flag(asked.length, `${asked.length} wholesale request${asked.length === 1 ? '' : 's'} are not confirmed or declined.`, 'No wholesale request is sitting open.', 'look') }),
  ];
}

function flag(count, whenSome, whenNone, hot = 'act') {
  if (!count) return { status: 'clear', detail: whenNone };
  return { status: hot, detail: whenSome };
}

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function duplicateCount(customers) {
  const phones = new Map();
  const names = new Map();
  customers.forEach(c => {
    const phone = String(c.phone || '').replace(/\D/g, '').slice(-7);
    const name = String(c.name || '').toLowerCase().replace(/[^a-z]/g, '');
    if (phone) phones.set(phone, (phones.get(phone) || 0) + 1);
    if (name) names.set(name, (names.get(name) || 0) + 1);
  });
  const groups = [...phones.values(), ...names.values()].filter(n => n > 1).length;
  return groups;
}

module.exports = { buildRounds, loyaltyTier, quoteDelivery, suggestNext };
