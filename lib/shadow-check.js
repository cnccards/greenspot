// Daily shadow check. The store uploads one day (or more) of sales from its CURRENT system.
// Each sale is run through OUR rules. Nothing here changes a sale or stock. The output says what we would have
// blocked, and what needs a person to look at. Only the uploaded file and this store's own stock are used.
const { shadowReport } = require('./migrate');

const round2 = n => Math.round(n * 100) / 100;

function dayKey(text) {
  const t = String(text || '').trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return null;
}

// rows: from salesFromCsv. lots: this store's stock. confirmed: the store's confirmed rules (or null).
function checkDailySales(rows, { lots = [], confirmed = null } = {}) {
  const bySku = new Map(lots.map(l => [l.sku, l]));
  const groups = new Map();
  for (const r of rows) {
    const day = dayKey(r.date) || 'no date';
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(r);
  }
  const days = [...groups.entries()].sort(([a], [b]) => (a < b ? 1 : -1)).map(([day, sales]) => {
    const items = [];
    const add = (r, kind, reason, amount) => items.push({ line: r.line, receipt: r.receipt, date: r.date, sku: r.sku, kind, reason, amount: round2(Number(amount) || 0) });
    for (const r of sales) {
      if (!dayKey(r.date)) add(r, 'review', 'Date not recognized', 0);
      const lot = bySku.get(r.sku);
      if (!lot) add(r, 'block', 'Product is not in our stock list, so we would not sell it', r.total);
      else if (lot.labResult && lot.labResult !== 'Pass') add(r, 'block', `Lot is ${lot.labResult} in our system, so we would not sell it`, r.total);
      else if (!lot.labResult) add(r, 'review', 'No lab result on file for this lot', r.total);
      if (r.idChecked !== null && r.idChecked !== 'yes' && r.idChecked !== 'y' && r.idChecked !== 'true') add(r, 'block', 'No ID check recorded for this sale', r.total);
      if (r.medical === 'yes' || r.medical === 'y' || r.medical === 'true') add(r, 'review', 'Medical sale: the registry check cannot be verified from this file', r.total);
      if (confirmed && confirmed.onlinePurchaseLimitGrams && r.grams !== null && r.grams > confirmed.onlinePurchaseLimitGrams) add(r, 'review', `Over the ${confirmed.onlinePurchaseLimitGrams} g purchase limit`, r.total);
    }
    const tax = shadowReport(sales.map(s => ({ ...s, tax: s.tax })), { products: [...bySku.values()], confirmed });
    if (tax.taxMismatchCount) {
      tax.taxMismatches.forEach(m => items.push({ line: null, receipt: m.receipt, date: m.date, sku: null, kind: 'review', reason: `Tax collected $${m.collected} but the store rate gives $${m.expected}`, amount: round2(Math.abs(m.collected - m.expected)) }));
    }
    const totals = sales.reduce((t, s) => ({ sales: t.sales + 1, revenue: round2(t.revenue + s.total), tax: round2(t.tax + (s.tax || 0)) }), { sales: 0, revenue: 0, tax: 0 });
    return {
      day,
      totals,
      wouldBlock: items.filter(i => i.kind === 'block').length,
      needsReview: items.filter(i => i.kind === 'review').length,
      items: items.slice(0, 500),
    };
  });
  return { days, note: 'ID scans are checked only if the file has an "ID checked" column. Medical registry IDs are never in this file.' };
}

module.exports = { checkDailySales, dayKey };
