const { methodShares } = require('./split');
// Leadership figures: what owners and decision makers need on one page.
// Pure functions. The server passes in the data, so every figure can be tested on its own.
// Dates are the store's local calendar days (timezone given), and a sale counts on the day it was completed.

const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
const round1 = n => Math.round((Number(n) || 0) * 10) / 10;

// The calendar day (YYYY-MM-DD) of a moment, in a timezone.
function dayIn(iso, tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}
const todayIn = tz => dayIn(new Date().toISOString(), tz);
function addDays(ymd, n) {
  const d = new Date(ymd + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const dayCount = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000) + 1;
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));

// Revenue is before tax: subtotal less discounts, the same way the sales report counts it.
const revenueOf = o => (Number(o.subtotal) || 0) - (Number(o.discount) || 0);
const gramsOf = o => (o.items || []).reduce((s, i) => s + (i.unit === 'each' ? 0 : (Number(i.grams) || 0)), 0);
const changePct = (now, before) => (before ? round1(((now - before) / before) * 100) : null);

function totalsOf(list) {
  const revenue = list.reduce((s, o) => s + revenueOf(o), 0);
  return {
    sales: list.length,
    revenue: round2(revenue),
    discount: round2(list.reduce((s, o) => s + (Number(o.discount) || 0), 0)),
    tax: round2(list.reduce((s, o) => s + (Number(o.tax) || 0), 0)),
    total: round2(list.reduce((s, o) => s + (Number(o.total) || 0), 0)),
    grams: round2(list.reduce((s, o) => s + gramsOf(o), 0)),
    avgBasket: list.length ? round2(revenue / list.length) : 0,
  };
}

// FEATURE_FOR maps a setup question's "needed for" to the store feature that switches it on.
const FEATURE_FOR = { medical: 'medical', medical_delivery: 'medical', delivery: 'delivery', state_tracking: 'stateTracking' };
function openSetupCount(setupItems, features) {
  return setupItems.filter(i => i.status !== 'confirmed' && (i.neededFor === 'always' || (FEATURE_FOR[i.neededFor] && features[FEATURE_FOR[i.neededFor]]))).length;
}

// Refunds are counted before tax, the same as revenue. A return's refund includes tax, so take the share that is revenue.
// returns: [{ orderId, refundAmount, at }]. A return counts on the day it was made, in the store's timezone.
function refundsIn(returns, orderById, tz, a, b) {
  let total = 0, count = 0;
  for (const r of returns) {
    const d = dayIn(r.at, tz);
    if (d < a || d > b) continue;
    const o = orderById.get(r.orderId);
    const share = o && Number(o.total) > 0 ? revenueOf(o) / Number(o.total) : 1;
    total += (Number(r.refundAmount) || 0) * share;
    count += 1;
  }
  return { refunds: round2(total), returns: count };
}

// input: { orders, returns, lots, reorder, stores: [{ id, name, salesOpen, features, setupItems }], records: { count, chainOk, brokenAt, lastCheckpointAt }, tz, from, to, now }
function leadershipReport(input) {
  const { orders = [], returns = [], lots = [], reorder = [], stores = [], records = {}, tz = 'America/Detroit', from, to, now = new Date() } = input;
  if (!isDay(from) || !isDay(to) || from > to) throw new Error('from and to must be dates, with from on or before to');
  const days = dayCount(from, to);
  const priorTo = addDays(from, -1);
  const priorFrom = addDays(from, -days);
  const inWindow = (o, a, b) => { const d = dayIn(o.completedAt || o.createdAt, tz); return d >= a && d <= b; };
  const completed = orders.filter(o => o.status === 'completed');
  const sales = completed.filter(o => inWindow(o, from, to));
  const prior = completed.filter(o => inWindow(o, priorFrom, priorTo));

  const cur = totalsOf(sales);
  const before = totalsOf(prior);
  const orderById = new Map(orders.map(o => [o.id, o]));
  const curRet = refundsIn(returns, orderById, tz, from, to);
  const beforeRet = refundsIn(returns, orderById, tz, priorFrom, priorTo);
  const netRevenue = round2(cur.revenue - curRet.refunds);
  const priorNet = round2(before.revenue - beforeRet.refunds);
  const medical = sales.filter(o => o.saleType === 'medical');
  const medTotals = totalsOf(medical);
  const adultTax = round2(sales.filter(o => o.saleType !== 'medical').reduce((s, o) => s + (Number(o.tax) || 0), 0));

  // Every day in the period, so the chart has no gaps.
  const daily = [];
  const byDay = new Map();
  for (const o of sales) {
    const d = dayIn(o.completedAt || o.createdAt, tz);
    const row = byDay.get(d) || { date: d, sales: 0, revenue: 0 };
    row.sales += 1; row.revenue += revenueOf(o);
    byDay.set(d, row);
  }
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const row = byDay.get(d) || { date: d, sales: 0, revenue: 0 };
    daily.push({ date: d, sales: row.sales, revenue: round2(row.revenue) });
  }

  const storeRows = stores.map(st => {
    const mine = sales.filter(o => o.storeId === st.id);
    const t = totalsOf(mine);
    const unverifiedTax = mine.filter(o => o.taxRateVerified === false).length;
    return {
      storeId: st.id, name: st.name, sales: t.sales, revenue: t.revenue, grams: t.grams,
      medicalSales: mine.filter(o => o.saleType === 'medical').length,
      salesOpen: !!st.salesOpen, openSetup: openSetupCount(st.setupItems || [], st.features || {}), unverifiedTaxSales: unverifiedTax,
    };
  });

  const productMap = new Map();
  for (const o of sales) for (const i of o.items || []) {
    const p = productMap.get(i.strain) || { strain: i.strain, grams: 0, packages: 0, revenue: 0 };
    // Edibles are counted in packages, never grams.
    if (i.unit === 'each') p.packages += Number(i.grams) || 0; else p.grams += Number(i.grams) || 0;
    p.revenue += (Number(i.price) || 0) - (Number(i.discount) || 0);
    productMap.set(i.strain, p);
  }
  const topProducts = [...productMap.values()]
    .map(p => ({ strain: p.strain, grams: round2(p.grams), packages: p.packages, revenue: round2(p.revenue) }))
    .sort((a, b) => b.revenue - a.revenue).slice(0, 8);

  const payMap = new Map();
  for (const o of sales) for (const { method, amount } of methodShares(o, revenueOf(o))) payMap.set(method, (payMap.get(method) || 0) + amount);
  const paymentMix = [...payMap.entries()].map(([method, revenue]) => ({ method, revenue: round2(revenue), share: cur.revenue ? round1((revenue / cur.revenue) * 100) : 0 }))
    .sort((a, b) => b.revenue - a.revenue);

  const lowStock = reorder.filter(r => r.daysLeft !== null && r.daysLeft !== undefined && r.daysLeft <= 21).map(r => ({ strain: r.strain, sku: r.sku, daysLeft: r.daysLeft, onHand: r.onHand }));
  const inventory = {
    lots: lots.length,
    gramsOnHand: round2(lots.reduce((s, l) => s + (Number(l.quantity) || 0), 0)),
    uncategorized: lots.filter(l => !l.category).length,
    labPending: lots.filter(l => l.labResult === 'Pending').length,
    lowStock,
  };

  const checkpointAgeDays = records.lastCheckpointAt ? Math.floor((now - new Date(records.lastCheckpointAt)) / 86400000) : null;
  const compliance = {
    records: records.count || 0, chainOk: records.chainOk !== false, brokenAt: records.brokenAt || null,
    lastCheckpointAt: records.lastCheckpointAt || null, checkpointAgeDays,
  };

  const alerts = [];
  for (const s of storeRows) {
    if (!s.salesOpen) alerts.push({ level: 'warn', text: `${s.name}: sales are closed until Green Spot confirms the state rules.` });
    if (s.openSetup) alerts.push({ level: 'warn', text: `${s.name}: ${s.openSetup} setup question(s) still open for the features it uses.` });
    if (s.unverifiedTaxSales) alerts.push({ level: 'warn', text: `${s.name}: ${s.unverifiedTaxSales} sale(s) used a placeholder tax rate.` });
  }
  if (!compliance.chainOk) alerts.push({ level: 'warn', text: `The compliance record chain does not check out at record ${compliance.brokenAt}. Do not change records by hand.` });
  if (checkpointAgeDays === null) alerts.push({ level: 'info', text: 'No record check has been emailed yet.' });
  else if (checkpointAgeDays > 7) alerts.push({ level: 'info', text: `The last record check was emailed ${checkpointAgeDays} days ago.` });
  if (inventory.uncategorized) alerts.push({ level: 'warn', text: `${inventory.uncategorized} lot(s) have no category and count as concentrate toward the limit.` });
  if (inventory.labPending) alerts.push({ level: 'info', text: `${inventory.labPending} lot(s) are waiting on lab results and cannot be sold.` });
  if (lowStock.length) alerts.push({ level: 'warn', text: `${lowStock.length} lot(s) have 21 days of stock or less.` });
  if (before.revenue && cur.revenue < before.revenue * 0.9) alerts.push({ level: 'info', text: `Revenue is down ${Math.abs(changePct(cur.revenue, before.revenue))}% on the prior period.` });

  return {
    period: { from, to, days },
    prior: { from: priorFrom, to: priorTo },
    kpis: {
      ...cur,
      revenueChangePct: changePct(cur.revenue, before.revenue),
      salesChangePct: changePct(cur.sales, before.sales),
      priorRevenue: before.revenue,
      medicalSales: medical.length,
      medicalRevenue: medTotals.revenue,
      medicalShare: cur.revenue ? round1((medTotals.revenue / cur.revenue) * 100) : 0,
      medicalTax: medTotals.tax,
      adultTax,
      refunds: curRet.refunds,
      returns: curRet.returns,
      netRevenue,
      netRevenueChangePct: changePct(netRevenue, priorNet),
    },
    daily,
    stores: storeRows,
    topProducts,
    paymentMix,
    inventory,
    compliance,
    alerts,
  };
}

// Plain-text version for the owner's email.
function leadershipText(r) {
  const k = r.kpis;
  const change = k.revenueChangePct === null ? 'no prior period to compare' : `${k.revenueChangePct > 0 ? '+' : ''}${k.revenueChangePct}% vs prior period`;
  const lines = [
    `Leadership figures, ${r.period.from} to ${r.period.to}`,
    `Revenue before tax: $${k.revenue.toFixed(2)} (${change})`,
    `Returns: $${(k.refunds || 0).toFixed(2)} refunded across ${k.returns || 0} return(s). Net revenue after returns: $${(k.netRevenue ?? k.revenue).toFixed(2)}.`,
    `Sales: ${k.sales}. Average sale $${k.avgBasket.toFixed(2)}. Medical share ${k.medicalShare}%.`,
    `Tax collected: $${k.tax.toFixed(2)} (adult use $${k.adultTax.toFixed(2)}, medical $${k.medicalTax.toFixed(2)}).`,
  ];
  if (r.alerts.length) {
    lines.push('', 'Needs attention:');
    for (const a of r.alerts) lines.push(`- ${a.text}`);
  } else {
    lines.push('', 'Nothing needs attention this week.');
  }
  return lines.join('\n');
}

module.exports = { leadershipReport, leadershipText, todayIn, addDays, isDay, dayIn };
