const { methodShares } = require('./split');
// Owner summary: the numbers an owner checks each day, compared with the period before, plus when and
// what sells. Pure functions over the order and customer lists. Money is before tax unless a field says otherwise.

const DAY_MS = 86400000;
const r2 = n => Math.round(n * 100) / 100;

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY_MS); }

// The same number of days, immediately before the chosen range.
function previousPeriod(from, to) {
  const len = daysBetween(from, to) + 1;
  const prevTo = addDays(from, -1);
  return { from: addDays(prevTo, -(len - 1)), to: prevTo };
}

// Local date, hour and weekday for a timestamp in the store's time zone.
function localParts(iso, tz) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false, weekday: 'short' });
  const p = Object.fromEntries(f.formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, weekday: weekdays.indexOf(p.weekday) };
}

function completedIn(orders, from, to, tz) {
  return orders
    .filter(o => o.status === 'completed')
    .map(o => ({ o, when: localParts(o.createdAt, tz) }))
    .filter(({ when }) => (!from || when.date >= from) && (!to || when.date <= to));
}

const gramsOf = o => (o.items || []).reduce((s, i) => s + (i.unit === 'each' ? 0 : (Number(i.grams) || 0)), 0);

function summarize(sales) {
  const n = sales.length;
  const gross = sales.reduce((s, { o }) => s + (o.subtotal || 0), 0);
  const discounts = sales.reduce((s, { o }) => s + (o.discount || 0), 0);
  const revenue = gross - discounts;
  const tax = sales.reduce((s, { o }) => s + (o.tax || 0), 0);
  const total = sales.reduce((s, { o }) => s + (o.total || 0), 0);
  const grams = sales.reduce((s, { o }) => s + gramsOf(o), 0);
  return {
    sales: n,
    grams: r2(grams),
    gross: r2(gross),
    discounts: r2(discounts),
    revenue: r2(revenue),
    tax: r2(tax),
    total: r2(total),
    averageSale: n ? r2(revenue / n) : 0,
    discountShare: gross ? r2(discounts / gross) : 0,
  };
}

// Percentage change from the previous period. null when there was nothing to compare with.
function changes(now, before) {
  const out = {};
  for (const k of ['sales', 'grams', 'revenue', 'total', 'averageSale']) {
    out[k] = { now: now[k], before: before[k], changePct: before[k] ? Math.round(((now[k] - before[k]) / before[k]) * 1000) / 10 : null };
  }
  return out;
}

function paymentMix(sales) {
  const byMethod = new Map();
  for (const { o } of sales) {
    // A split sale counts toward each method it used, in proportion to what each part paid.
    for (const { method, amount } of methodShares(o, o.total || 0)) {
      const g = byMethod.get(method) || { method, sales: 0, revenue: 0 };
      g.sales += 1;
      g.revenue += amount;
      byMethod.set(method, g);
    }
  }
  const all = [...byMethod.values()].reduce((s, g) => s + g.revenue, 0);
  return [...byMethod.values()]
    .map(g => ({ ...g, revenue: r2(g.revenue), share: all ? r2(g.revenue / all) : 0 }))
    .sort((a, b) => b.revenue - a.revenue);
}

function topProducts(sales, limit = 5) {
  const byStrain = new Map();
  for (const { o } of sales) {
    for (const i of o.items || []) {
      const g = byStrain.get(i.strain) || { strain: i.strain, grams: 0, revenue: 0 };
      if (i.unit !== 'each') g.grams += Number(i.grams) || 0;
      g.revenue += (i.price || 0) - (i.discount || 0);
      byStrain.set(i.strain, g);
    }
  }
  return [...byStrain.values()]
    .map(g => ({ ...g, grams: r2(g.grams), revenue: r2(g.revenue) }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, limit);
}

// Sales by weekday and hour, so staff can see the busy times. Returns every cell, plus the busiest one.
function busyTimes(sales) {
  const cells = [];
  for (let w = 0; w < 7; w++) for (let h = 0; h < 24; h++) cells.push({ weekday: w, hour: h, sales: 0, revenue: 0 });
  for (const { o, when } of sales) {
    const c = cells[when.weekday * 24 + when.hour];
    c.sales += 1;
    c.revenue += (o.total || 0);
  }
  cells.forEach(c => { c.revenue = r2(c.revenue); });
  const busiest = cells.reduce((best, c) => (c.sales > (best ? best.sales : 0) ? c : best), null);
  return { cells, busiest };
}

function dailySeries(sales, from, to) {
  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push({ date: d, sales: 0, revenue: 0 });
  const byDate = new Map(days.map(x => [x.date, x]));
  for (const { o, when } of sales) {
    const d = byDate.get(when.date);
    if (!d) continue;
    d.sales += 1;
    d.revenue += (o.total || 0);
  }
  days.forEach(d => { d.revenue = r2(d.revenue); });
  return days;
}

// New and returning customers. A customer is returning if they bought something before the range.
function customerMix(allCompleted, sales, from, tz) {
  const firstBuy = new Map();
  for (const { o } of allCompleted) {
    if (o.customerId == null) continue;
    const when = localParts(o.createdAt, tz).date;
    if (!firstBuy.has(o.customerId) || when < firstBuy.get(o.customerId)) firstBuy.set(o.customerId, when);
  }
  const inRange = new Set();
  let anonymous = 0;
  for (const { o } of sales) {
    if (o.customerId == null) { anonymous += 1; continue; }
    inRange.add(o.customerId);
  }
  let newCount = 0, returning = 0;
  for (const id of inRange) {
    if (firstBuy.get(id) && firstBuy.get(id) < from) returning += 1; else newCount += 1;
  }
  const identified = inRange.size;
  return {
    identified,
    newCustomers: newCount,
    returningCustomers: returning,
    anonymousSales: anonymous,
    returningShare: identified ? r2(returning / identified) : 0,
  };
}

// Money handed back in a period. A refund includes its tax, so the pre-tax part uses the same split the reports use.
function refundsIn(returns, orders, from, to, tz) {
  const byId = new Map(orders.map(o => [o.id, o]));
  let amount = 0, preTax = 0;
  for (const r of returns || []) {
    const o = byId.get(r.orderId);
    if (!o) continue;
    const day = localParts(r.at, tz).date;
    if ((from && day < from) || (to && day > to)) continue;
    const rev = (o.subtotal || 0) - (o.discount || 0);
    if (!rev || !o.total) continue;
    const a = Number(r.refundAmount) || 0;
    amount += a; preTax += a * (rev / o.total);
  }
  return { amount: r2(amount), preTax: r2(preTax) };
}

function buildSummary({ orders, customers = [], returns = [], from, to, tz = 'America/Detroit' }) {
  if (!from || !to || daysBetween(from, to) < 0) throw new Error('Choose a start date on or before the end date');
  if (daysBetween(from, to) > 366) throw new Error('Choose a range of a year or less');
  const prev = previousPeriod(from, to);
  const current = completedIn(orders, from, to, tz);
  const before = completedIn(orders, prev.from, prev.to, tz);
  // Refunds come off the period they were made in, so this summary matches the Overview's sales figure.
  const netOf = (sales, a, b) => {
    const base = summarize(sales);
    const back = refundsIn(returns, orders, a, b, tz);
    return {
      ...base,
      returned: back.amount,
      revenue: r2(base.revenue - back.preTax),
      tax: r2(base.tax - (back.amount - back.preTax)),
      total: r2(base.total - back.amount),
      averageSale: base.sales ? r2((base.revenue - back.preTax) / base.sales) : 0,
    };
  };
  const now = netOf(current, from, to);
  const was = netOf(before, prev.from, prev.to);
  const everything = completedIn(orders, null, to, tz);
  return {
    period: { from, to, timezone: tz },
    previousPeriod: prev,
    summary: now,
    previous: was,
    changes: changes(now, was),
    daily: dailySeries(current, from, to),
    payments: paymentMix(current),
    products: topProducts(current),
    busyTimes: busyTimes(current),
    customers: customerMix(everything, current, from, tz),
  };
}

// Plain names for payment codes in emails and reports.
const PAYMENT_WORDS = { cash: 'Cash', pin_debit: 'Debit card', ach: 'Bank transfer', sandbox: 'Test payment', card: 'Card' };
function money(n) { return '$' + Number(n || 0).toFixed(2); }
function signed(pct) { return pct === null || pct === undefined ? 'no comparison' : `${pct > 0 ? '+' : ''}${pct}% vs before`; }

// Plain text for an email. Plain text only, so nothing a sale or product name contains can add markup.
function summaryText(result, title) {
  const c = result.changes, s = result.summary;
  const lines = [
    `${title}`,
    `Period: ${result.period.from} to ${result.period.to} (${result.period.timezone})`,
    '',
    `Sales: ${s.sales} (${signed(c.sales.changePct)})`,
    `Revenue before tax: ${money(s.revenue)} (${signed(c.revenue.changePct)})`,
    `Discounts given: ${money(s.discounts)} (${Math.round(s.discountShare * 1000) / 10}% of gross)`,
    `Tax: ${money(s.tax)}`,
    ...(s.returned ? [`Refunded: ${money(s.returned)} (already taken off the totals above)`] : []),
    `Total taken: ${money(s.total)} (${signed(c.total.changePct)})`,
    `Average sale before tax: ${money(s.averageSale)} (${signed(c.averageSale.changePct)})`,
    `Grams sold: ${s.grams} g`,
    '',
    'Payments:',
    ...(result.payments.length ? result.payments.map(p => `  ${PAYMENT_WORDS[p.method] || p.method}: ${money(p.revenue)} (${Math.round(p.share * 100)}%)`) : ['  No sales in this period']),
    '',
    'Top products:',
    ...(result.products.length ? result.products.map(p => `  ${p.strain}: ${money(p.revenue)}, ${p.grams} g`) : ['  No sales in this period']),
    '',
    `Customers: ${result.customers.identified} identified (${result.customers.newCustomers} new, ${result.customers.returningCustomers} returning), ${result.customers.anonymousSales} sales without a customer`,
  ];
  const b = result.busyTimes.busiest;
  if (b && b.sales) lines.push(`Busiest hour: ${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][b.weekday]} ${b.hour}:00 (${b.sales} sales)`);
  return lines.join('\n') + '\n';
}

module.exports = { summaryText, buildSummary, previousPeriod, summarize, changes, paymentMix, topProducts, busyTimes, dailySeries, customerMix, localParts };
