// Moving in from another system: sales history (for shadow mode), the side-by-side check, and the ROI estimate.
// Nothing here changes live sales. Every number comes from the store's own file or the owner's own inputs.
const { parseCsv } = require('./inventory-import');

const SALE_ALIASES = {
  date: ['date', 'sale date', 'sold at', 'datetime', 'date time', 'transaction date'],
  receipt: ['receipt', 'receipt number', 'sale id', 'transaction id', 'sale #'],
  sku: ['sku', 'product sku', 'item sku', 'product id'],
  grams: ['grams', 'quantity', 'qty', 'weight grams', 'amount grams'],
  price: ['price', 'unit price', 'unit price usd'],
  total: ['total', 'sale total', 'amount', 'line total'],
  tax: ['tax', 'tax collected', 'sales tax', 'tax amount'],
  payment: ['payment', 'payment method', 'tender'],
  idChecked: ['id checked', 'id verified', 'id scanned'],
  medical: ['medical', 'medical sale', 'patient'],
};

function mapSaleHeaders(headers) {
  const norm = headers.map(h => String(h).trim().toLowerCase());
  const map = {};
  for (const [field, names] of Object.entries(SALE_ALIASES)) {
    const idx = norm.findIndex(h => names.includes(h));
    if (idx >= 0) map[field] = idx;
  }
  return map;
}

// Reads a sales-history file. Returns { rows, problems } or { error }.
function salesFromCsv(text) {
  const table = parseCsv(text);
  if (table.length < 2) return { error: 'The sales file needs a header row and at least one sale' };
  const map = mapSaleHeaders(table[0]);
  const missing = ['date', 'sku', 'grams', 'total'].filter(k => map[k] === undefined);
  if (missing.length) return { error: `The sales file is missing columns: ${missing.join(', ')}. Found: ${table[0].join(', ')}` };
  const rows = [], problems = [];
  table.slice(1).forEach((r, i) => {
    const line = i + 2;
    const num = k => (map[k] === undefined ? null : Number(String(r[map[k]] || '').replace(/[$,]/g, '')));
    const row = {
      line,
      date: String(r[map.date] || '').slice(0, 10),
      receipt: map.receipt === undefined ? null : String(r[map.receipt] || ''),
      sku: String(r[map.sku] || '').trim(),
      grams: num('grams'), price: num('price'), total: num('total'), tax: num('tax'),
      payment: map.payment === undefined ? null : String(r[map.payment] || '').trim(),
      idChecked: map.idChecked === undefined ? null : String(r[map.idChecked] || '').trim().toLowerCase(),
      medical: map.medical === undefined ? null : String(r[map.medical] || '').trim().toLowerCase(),
    };
    if (!row.sku || !row.date || !(row.total >= 0)) problems.push({ line, reason: 'Needs a date, a SKU, and a total' });
    else rows.push(row);
  });
  return { rows, problems };
}

const round2 = n => Math.round(n * 100) / 100;

// Compares a store's own history against the rules we confirmed. Returns totals, mismatches, and gaps.
function shadowReport(sales, { products = [], confirmed = null } = {}) {
  const known = new Set(products.map(p => p.sku));
  const unknownSkus = [...new Set(sales.filter(s => !known.has(s.sku)).map(s => s.sku))];
  const overLimit = confirmed && confirmed.onlinePurchaseLimitGrams
    ? sales.filter(s => s.grams !== null && s.grams > confirmed.onlinePurchaseLimitGrams).map(s => ({ receipt: s.receipt, date: s.date, grams: s.grams }))
    : [];
  const taxMismatches = [];
  if (confirmed && confirmed.taxRate !== undefined) {
    for (const s of sales) {
      if (s.tax === null) continue;
      const expected = round2(s.total * confirmed.taxRate); // assumes tax is added on top of the total; the owner checks the first few by hand
      if (Math.abs(expected - s.tax) > 0.01) taxMismatches.push({ receipt: s.receipt, date: s.date, collected: s.tax, expected });
    }
  }
  const totals = sales.reduce((t, s) => ({ sales: t.sales + 1, revenue: round2(t.revenue + s.total), tax: round2(t.tax + (s.tax || 0)) }), { sales: 0, revenue: 0, tax: 0 });
  return {
    totals,
    unknownSkus,
    overLimit,
    taxMismatches: taxMismatches.slice(0, 50),
    taxMismatchCount: taxMismatches.length,
    taxCheckRun: !!(confirmed && confirmed.taxRate !== undefined),
  };
}

// Owner's own inputs only. Every figure is shown with the formula, so the owner can change any number.
function roiEstimate(inputs) {
  const n = k => Number(inputs[k]);
  const need = ['hoursPerWeek', 'hourlyCost', 'reductionPercent'];
  const missing = need.filter(k => !(n(k) >= 0) || inputs[k] === '' || inputs[k] === undefined);
  if (missing.length) return { error: `Enter: ${missing.join(', ')}` };
  const reduction = n('reductionPercent') / 100;
  if (reduction > 1) return { error: 'Reduction must be 100% or less' };
  const timeSavings = round2(n('hoursPerWeek') * n('hourlyCost') * 52 * reduction);
  const errorSavings = round2((n('errorsPerMonth') || 0) * 12 * (n('costPerError') || 0));
  return {
    annualTimeSavings: timeSavings,
    annualErrorSavings: errorSavings,
    annualTotal: round2(timeSavings + errorSavings),
    formula: `Time: ${n('hoursPerWeek')} hours a week x $${n('hourlyCost')} an hour x 52 weeks x ${n('reductionPercent')}% reduction. Errors: ${n('errorsPerMonth') || 0} a month x 12 x $${n('costPerError') || 0}.`,
  };
}

module.exports = { salesFromCsv, shadowReport, roiEstimate, mapSaleHeaders };
