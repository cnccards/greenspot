// Reads a stock export (CSV) from another system and checks each row before anything is saved.
// Quantities are grams on hand. Prices are per sale unit (3.5 g).

const ALIASES = {
  sku: ['sku', 'product id', 'item id', 'barcode', 'id'],
  strain: ['strain', 'product', 'product name', 'name', 'item'],
  quantity: ['quantity', 'qty', 'grams', 'on hand', 'on_hand', 'stock', 'quantity (g)', 'qty (g)', 'grams on hand'],
  price: ['price', 'unit price', 'sale price', 'retail price'],
  category: ['category', 'type', 'product type'],
  labResult: ['lab result', 'lab', 'labresult', 'lab_result', 'test result', 'lab status'],
  notes: ['notes', 'note', 'description'],
  metrcTag: ['metrc tag', 'package tag', 'state tag', 'metrc package', 'package label'],
};

// Minimal CSV parser: handles quoted fields, commas inside quotes, and CRLF.
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', i = 0, quoted = false;
  const s = String(text || '').replace(/^\uFEFF/, '');
  while (i < s.length) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i += 2; continue; }
      if (c === '"') { quoted = false; i++; continue; }
      field += c; i++; continue;
    }
    if (c === '"') { quoted = true; i++; continue; }
    if (c === ',') { row.push(field); field = ''; i++; continue; }
    if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = ''; i++; continue;
    }
    field += c; i++;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim() !== ''));
}

function mapHeaders(headers) {
  const norm = headers.map(h => String(h).trim().toLowerCase());
  const map = {};
  for (const [field, names] of Object.entries(ALIASES)) {
    const idx = norm.findIndex(h => names.includes(h));
    if (idx >= 0) map[field] = idx;
  }
  return map;
}

const CATEGORY = { flower: 'flower', concentrate: 'concentrate', concentrates: 'concentrate', 'pre-roll': 'flower', preroll: 'flower', 'pre roll': 'flower' };
const LAB = { pass: 'Pass', passed: 'Pass', fail: 'Fail', failed: 'Fail', pending: 'Pending', '': 'Pending' };

// Returns { rows: [{ line, item, errors }], summary } without saving anything.
function checkImport(csvText) {
  const table = parseCsv(csvText);
  if (table.length < 2) return { error: 'The file needs a header row and at least one product' };
  const map = mapHeaders(table[0]);
  if (map.sku === undefined || map.strain === undefined || map.quantity === undefined || map.price === undefined) {
    return { error: 'The file must have columns for SKU, product name, quantity (grams), and price. Found: ' + table[0].join(', ') };
  }
  const seen = new Set();
  const out = [];
  table.slice(1).forEach((cells, n) => {
    const get = f => (map[f] !== undefined ? String(cells[map[f]] || '').trim() : '');
    const errors = [];
    const sku = get('sku'), strain = get('strain');
    const quantity = Number(get('quantity').replace(/[, g]/gi, ''));
    const price = Number(get('price').replace(/[$,]/g, ''));
    const category = CATEGORY[get('category').toLowerCase()] || null;
    const labRaw = get('labResult').toLowerCase();
    // A blank lab cell means "not sent", so it leaves an existing lab result alone. A new lot starts as Pending.
    const labResult = labRaw === '' ? undefined : (LAB[labRaw] !== undefined ? LAB[labRaw] : null);
    if (!sku) errors.push('SKU is missing');
    if (sku && seen.has(sku)) errors.push('SKU appears twice in this file');
    if (!strain) errors.push('Product name is missing');
    if (!(quantity >= 0) || get('quantity') === '') errors.push('Quantity must be grams, 0 or more');
    if (!(price >= 0) || get('price') === '') errors.push('Price must be 0 or more');
    if (!category) errors.push('Category must be flower or concentrate');
    if (labResult === null) errors.push('Lab result must be Pass, Fail, or Pending (or blank for pending)');
    const metrcTag = get('metrcTag').replace(/\s+/g, '');
    if (metrcTag && !/^[A-Za-z0-9]{20,30}$/.test(metrcTag)) errors.push('State package tag must be 20 to 30 letters and numbers');
    seen.add(sku);
    out.push({
      line: n + 2,
      item: errors.length ? null : { sku, strain, quantity, price: round2(price), category, labResult, notes: get('notes'), metrcTag: metrcTag || null },
      errors,
    });
  });
  const valid = out.filter(r => !r.errors.length).length;
  return { rows: out, summary: { total: out.length, valid, problems: out.length - valid } };
}
const round2 = n => Math.round(n * 100) / 100;

module.exports = { checkImport, parseCsv };
