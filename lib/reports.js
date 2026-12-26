const { dayOf } = require('./storeday');
const { methodShares } = require('./split');
// Sales reports, CSV export and reorder suggestions. Pure functions over the order and lot lists.

const FIELDS = {
  date: { label: 'Date', get: (o, tz) => dayOf(o.createdAt, tz) },
  time: { label: 'Time', get: o => new Date(o.createdAt).toTimeString().slice(0, 5) },
  orderId: { label: 'Order #', get: o => o.id },
  items: { label: 'Items', get: o => o.items.map(i => i.strain).join('; ') },
  grams: { label: 'Grams sold', get: o => o.items.reduce((s, i) => s + (i.grams || 0), 0) },
  subtotal: { label: 'Subtotal', get: o => o.subtotal },
  discount: { label: 'Discount', get: o => o.discount || 0 },
  tax: { label: 'Tax', get: o => o.tax },
  total: { label: 'Total', get: o => o.total },
  payment: { label: 'Payment', get: o => o.paymentMethod === 'split' ? ((o.payment && o.payment.splits) || []).map(p => `${p.method} ${Number(p.amount).toFixed(2)}`).join(' + ') : o.paymentMethod },
  customerId: { label: 'Customer #', get: o => o.customerId ?? '' },
};
const DEFAULT_FIELDS = ['date', 'time', 'items', 'total', 'payment'];

// Only whitelisted fields can be requested. Unknown names are ignored, never passed through.
function pickFields(requested) {
  const list = (Array.isArray(requested) ? requested : String(requested || '').split(','))
    .map(f => f.trim()).filter(f => FIELDS[f]);
  return list.length ? [...new Set(list)] : DEFAULT_FIELDS;
}

// zoneOf(storeId) gives each store's own time zone, so days follow the store. Without it, the default zone is used.
function salesReport(orders, { from, to, fields, zoneOf }) {
  const cols = pickFields(fields);
  const zone = o => (zoneOf ? zoneOf(o.storeId) : undefined);
  const rows = orders
    .filter(o => o.status === 'completed')
    .filter(o => (!from || dayOf(o.createdAt, zone(o)) >= from) && (!to || dayOf(o.createdAt, zone(o)) <= to))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(o => Object.fromEntries(cols.map(c => [c, FIELDS[c].get(o, zone(o))])));
  return { columns: cols.map(c => ({ key: c, label: FIELDS[c].label })), rows, total: rows.reduce((s, r) => s + (Number(r.total) || 0), 0) };
}

// CSV cell escaping: quote when needed, and neutralise spreadsheet formulas.
function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  // Only text can be a formula. A negative number such as -3.55 is a number, so it is left as it is.
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function toCsv(report) {
  const head = report.columns.map(c => csvCell(c.label)).join(',');
  const body = report.rows.map(r => report.columns.map(c => csvCell(r[c.key])).join(','));
  return [head, ...body].join('\r\n') + '\r\n';
}

// Suggest reorders from recent sales. Velocity = grams sold per day over the window.
// Suggested quantity covers `coverDays` of sales at that velocity, minus what is on hand.
function reorderSuggestions(lots, orders, { now = new Date(), windowDays = 14, coverDays = 30, alertDays = 21 } = {}) {
  const since = new Date(now.getTime() - windowDays * 86400000).toISOString();
  const soldBySku = new Map();
  orders.filter(o => o.status === 'completed' && o.createdAt >= since).forEach(o =>
    o.items.forEach(i => soldBySku.set(i.sku, (soldBySku.get(i.sku) || 0) + (i.grams || 0))));

  return lots.map(l => {
    const sold = soldBySku.get(l.sku) || 0;
    const perDay = Math.round((sold / windowDays) * 100) / 100;
    const daysLeft = perDay > 0 ? Math.round((l.quantity / perDay) * 10) / 10 : null;
    const suggestedGrams = perDay > 0 ? Math.max(0, Math.ceil(perDay * coverDays - l.quantity)) : 0;
    const status = l.labResult && l.labResult !== 'Pass' ? 'hold'
      : perDay === 0 ? 'no_sales'
      : daysLeft <= alertDays ? 'reorder_now'
      : 'ok';
    return { id: l.id, sku: l.sku, strain: l.strain, onHand: l.quantity, soldLast: windowDays, gramsPerDay: perDay, daysLeft, suggestedGrams, status };
  }).sort((a, b) => {
    const rank = { reorder_now: 0, hold: 1, no_sales: 2, ok: 3 };
    return rank[a.status] - rank[b.status] || (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9);
  });
}

module.exports = { FIELDS, pickFields, salesReport, toCsv, csvCell, reorderSuggestions };

// Breakdowns for one question at a time: by strain, by day, or by payment method.
// Revenue is before tax (subtotal less discount), so every grouping adds up the same way.
const GROUP_BY = {
  strain: 'Strain',
  day: 'Day',
  payment: 'Payment',
  store: 'Store',
};

// returns (optional): [{ orderId, refundAmount, lines: [{ grams }], at }]. Money and grams come back off the payment method the sale was paid with,
// shared out the same way a split sale is. The sale count does not change, since a return does not undo the sale.
function groupedSales(orders, { from, to, by, returns = [], zoneOf }) {
  const zone = o => (zoneOf ? zoneOf(o.storeId) : undefined);
  if (!GROUP_BY[by]) throw new Error('groupBy must be one of: ' + Object.keys(GROUP_BY).join(', '));
  const sales = orders
    .filter(o => o.status === 'completed')
    .filter(o => (!from || dayOf(o.createdAt, zone(o)) >= from) && (!to || dayOf(o.createdAt, zone(o)) <= to));
  const groups = new Map();
  const bump = (key, o, grams, revenue) => {
    const g = groups.get(key) || { group: key, sales: 0, grams: 0, revenue: 0, _orders: new Set() };
    if (!g._orders.has(o.id)) { g._orders.add(o.id); g.sales += 1; }
    g.grams += grams; g.revenue += revenue;
    groups.set(key, g);
  };
  for (const o of sales) {
    if (by === 'strain') {
      for (const i of o.items) bump(i.strain, o, i.grams || 0, (i.price || 0) - (i.discount || 0));
    } else if (by === 'payment') {
      // A split sale is counted under each method it used, with its grams and revenue shared out in proportion.
      const rev = (o.subtotal || 0) - (o.discount || 0);
      const grams = o.items.reduce((s, i) => s + (i.grams || 0), 0);
      for (const { method, amount } of methodShares(o, rev)) bump(method, o, rev ? grams * (amount / rev) : 0, amount);
    } else {
      const key = by === 'day' ? dayOf(o.createdAt, zone(o)) : String(o.storeId);
      bump(key, o, o.items.reduce((s, i) => s + (i.grams || 0), 0), (o.subtotal || 0) - (o.discount || 0));
    }
  }
  // Returns are netted in every grouping: money and grams come off the group the return belongs to.
  // A return counts on the day it was made, and its refund is taken before tax, the same as sales revenue.
  const takeOff = (key, revenue, grams) => {
    const g = groups.get(key) || { group: key, sales: 0, grams: 0, revenue: 0, _orders: new Set() };
    g.revenue -= revenue; g.grams -= grams;
    groups.set(key, g);
  };
  const byId = new Map(orders.map(o => [o.id, o]));
  const saleIds = new Set(sales.map(o => o.id));
  for (const r of returns) {
    const o = byId.get(r.orderId);
    if (!o || !saleIds.has(o.id)) continue;
    const day = dayOf(r.at, zone(o)); // the same day as the sale, in the store's time zone
    if ((from && day < from) || (to && day > to)) continue;
    const rev = (o.subtotal || 0) - (o.discount || 0);
    if (!rev || !o.total) continue;
    const ratio = rev / o.total; // takes tax back out of the refund
    if (by === 'payment') {
      const preTax = (Number(r.refundAmount) || 0) * ratio;
      const grams = (r.lines || []).reduce((s, l) => s + (Number(l.grams) || 0), 0);
      for (const { method, amount } of methodShares(o, rev)) takeOff(method, preTax * (amount / rev), grams * (amount / rev));
    } else if (by === 'strain') {
      for (const l of r.lines || []) takeOff(l.strain, (Number(l.refund) || 0) * ratio, Number(l.grams) || 0);
    } else if (by === 'day') {
      takeOff(day, (Number(r.refundAmount) || 0) * ratio, (r.lines || []).reduce((s, l) => s + (Number(l.grams) || 0), 0));
    } else if (by === 'store') {
      takeOff(String(o.storeId), (Number(r.refundAmount) || 0) * ratio, (r.lines || []).reduce((s, l) => s + (Number(l.grams) || 0), 0));
    }
  }
  const rows = [...groups.values()]
    .map(({ _orders, ...g }) => ({ ...g, grams: round2(g.grams), revenue: round2(g.revenue) }))
    .sort((a, b) => b.revenue - a.revenue);
  return {
    by,
    columns: [
      { key: 'group', label: GROUP_BY[by] },
      { key: 'sales', label: 'Sales' },
      { key: 'grams', label: 'Grams' },
      { key: 'revenue', label: 'Revenue before tax' },
    ],
    rows,
    total: round2(rows.reduce((s, r) => s + r.revenue, 0)),
  };
}

function round2(n) { return Math.round(n * 100) / 100; }

module.exports.groupedSales = groupedSales;
module.exports.GROUP_BY = GROUP_BY;
