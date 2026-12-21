// Stand-in for the state tracking system (Metrc), used for tests. It is NOT Metrc.
// It checks requests the way we expect Metrc to: the login header, the license number, and the receipt fields
// that lib/state-tracking.js sends. The endpoint follows Metrc's public API list (POST /sales/v2/receipts).
// Field names and rules are confirmed against the state sandbox before any real sale is sent.
const http = require('http');

const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;

function checkReceipt(r, license) {
  const errors = [];
  if (!DATE_TIME.test(r.SalesDateTime || '')) errors.push('SalesDateTime must look like 2026-12-21T00:00:00');
  if (!['Consumer', 'Patient'].includes(r.SalesCustomerType)) errors.push('SalesCustomerType must be Consumer or Patient');
  if (!r.ReceiptNumber) errors.push('ReceiptNumber is required');
  if (typeof r.IsFinal !== 'boolean') errors.push('IsFinal must be true or false');
  if (r.LicenseNumber !== license) errors.push('LicenseNumber does not match this license');
  if (!Array.isArray(r.Transactions) || !r.Transactions.length) errors.push('Transactions must list at least one item');
  (r.Transactions || []).forEach((t, i) => {
    if (!t.PackageLabel) errors.push(`Transaction ${i + 1} needs a package tag`);
    if (!(t.Quantity > 0)) errors.push(`Transaction ${i + 1} needs a quantity above zero`);
    if (!t.UnitOfMeasure) errors.push(`Transaction ${i + 1} needs a unit of measure`);
    if (!(t.TotalAmount >= 0)) errors.push(`Transaction ${i + 1} needs a total`);
  });
  return errors;
}

// keys: { vendorKey, userKey, license }. Returns { server, receipts } where receipts holds what was accepted.
function createStandIn({ vendorKey, userKey, license }) {
  const receipts = [];
  const expected = 'Basic ' + Buffer.from(`${vendorKey}:${userKey}`).toString('base64');
  const server = http.createServer((req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    const url = new URL(req.url, 'http://stand-in');
    if (req.method !== 'POST' || url.pathname !== '/sales/v2/receipts') return send(404, { message: 'Not found in this stand-in' });
    if (req.headers.authorization !== expected) return send(401, { message: 'Keys do not match this login' });
    if (url.searchParams.get('licenseNumber') !== license) return send(400, { message: 'licenseNumber is missing or wrong' });
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      let list;
      try { list = JSON.parse(raw); } catch (e) { return send(400, { message: 'Body is not JSON' }); }
      if (!Array.isArray(list)) return send(400, { message: 'Body must be a list of receipts' });
      const errors = list.flatMap((r, i) => checkReceipt(r, license).map(e => `Receipt ${i + 1}: ${e}`));
      if (errors.length) return send(400, { message: 'Receipt rejected', errors });
      list.forEach(r => receipts.push(r));
      send(200, { accepted: list.length });
    });
  });
  return { server, receipts };
}

module.exports = { createStandIn, checkReceipt };
