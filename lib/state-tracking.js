// Sends sales to a state tracking system (Metrc). Keys are stored encrypted and never sent back to the browser.
// The request shape and endpoint follow Metrc's public API documentation. Field names are confirmed in the state sandbox before go-live.
const { decryptSecret } = require('./secrets');

let transport = null; // tests replace this to capture requests
const { isDemoMode } = require('./demo-mode');

const metrcBase = state => `https://api-${String(state).toLowerCase()}.metrc.com`;
const authHeader = (vendorKey, userKey) => 'Basic ' + Buffer.from(`${vendorKey}:${userKey}`).toString('base64');

// Builds the receipt body. Every line needs a state package tag, so products without one are reported back, not sent.
function buildReceipt(item, { license, tagFor }) {
  const missing = [];
  const transactions = item.sale.lines.map(line => {
    const tag = tagFor(line.sku);
    if (!tag) missing.push(line.sku);
    return { PackageLabel: tag || null, Quantity: line.grams, UnitOfMeasure: 'Grams', TotalAmount: Math.round(line.price * line.grams * 100) / 100 };
  });
  return {
    missing,
    body: [{
      SalesDateTime: `${item.sale.date}T00:00:00`,
      SalesCustomerType: 'Consumer',
      ReceiptNumber: `GS-${item.id}`,
      IsFinal: true,
      LicenseNumber: license,
      Transactions: transactions,
    }],
  };
}

// Sends one queued sale. Returns { status: 'sent' | 'failed' | 'not_configured', error }.
async function sendQueueItem(item, cfg) {
  if (!cfg || !cfg.license || !cfg.vendorKey || !cfg.userKey) return { status: 'not_configured', error: 'Tracking account is not connected for this store yet' };
  const { body, missing } = buildReceipt(item, cfg);
  if (missing.length) return { status: 'failed', error: `Products without a state package tag: ${missing.join(', ')}` };
  if (isDemoMode()) return { status: 'failed', error: 'Demo site: nothing is sent to the state.' };
  const url = `${metrcBase(cfg.state)}/sales/v2/receipts?licenseNumber=${encodeURIComponent(cfg.license)}`;
  const request = { method: 'POST', url, headers: { Authorization: authHeader(cfg.vendorKey, cfg.userKey), 'Content-Type': 'application/json' }, body };
  try {
    const res = transport ? await transport(request) : await fetch(url, { method: 'POST', headers: request.headers, body: JSON.stringify(body) });
    if (!res.ok) return { status: 'failed', error: `The state system answered with status ${res.status}` };
    return { status: 'sent', error: null };
  } catch (err) {
    return { status: 'failed', error: 'The state system could not be reached. Try again later.' };
  }
}

// Reads a store's saved tracking account. Keys are decrypted only here, on the server.
function trackingConfig(st, state) {
  const t = st && st.tracking;
  if (!t) return null;
  try {
    return { state, license: t.license, vendorKey: decryptSecret(t.vendorKey), userKey: decryptSecret(t.userKey) };
  } catch (e) {
    return null;
  }
}

function setTransport(fn) { transport = fn; }

module.exports = { buildReceipt, sendQueueItem, trackingConfig, setTransport, metrcBase, authHeader };
