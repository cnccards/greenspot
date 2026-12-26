// Returns: a customer brings back part or all of a completed sale and is refunded.
// A return records what came back and what was refunded. It does NOT put the product back on the shelf:
// returned cannabis needs compliance sign-off first, so the product is kept out of stock and the record says so.

const REASON_MIN = 5, REASON_MAX = 140;
const money = n => Math.round((Number(n) || 0) * 100) / 100;

// Grams already returned for each line of a sale: { lineIndex: grams }.
function returnedByLine(returns, orderId) {
  const out = {};
  for (const r of returns || []) {
    if (r.orderId !== orderId) continue;
    for (const l of r.lines) out[l.line] = (out[l.line] || 0) + l.grams;
  }
  return out;
}

// Works out the refund for the lines asked for, or the whole remaining sale if none are named.
// Returns { error } or { lines, refundAmount }. Each refund includes its share of discount and tax.
function computeReturn(order, asked, returns) {
  if (!order || order.status !== 'completed') return { error: 'Only a completed sale can be returned' };
  const done = returnedByLine(returns, order.id);
  const remaining = order.items.map((it, idx) => ({ line: idx, grams: round(it.grams - (done[idx] || 0)) }));
  let picks;
  if (Array.isArray(asked) && asked.length) {
    picks = [];
    // The same line can be named twice in one request: the grams for it add up against what is left.
    const asking = {};
    for (const a of asked) {
      const line = Number(a && a.line), grams = Number(a && a.grams);
      if (!Number.isInteger(line) || !order.items[line]) return { error: 'That line is not on this sale' };
      if (!(grams > 0)) return { error: 'Enter the grams to return, above zero' };
      asking[line] = (asking[line] || 0) + grams;
      const left = remaining[line].grams;
      if (asking[line] > left + 1e-9) return { error: `Only ${left} g of ${order.items[line].strain} is left to return` };
      picks.push({ line, grams: round(grams) });
    }
  } else {
    picks = remaining.filter(r => r.grams > 0).map(r => ({ line: r.line, grams: r.grams }));
  }
  if (!picks.length) return { error: 'Nothing is left to return on this sale' };
  const net = (order.subtotal || 0) - (order.discount || 0);
  const ratio = net > 0 ? (order.total || 0) / net : 1; // carries tax through
  const lines = picks.map(p => {
    const item = order.items[p.line];
    const share = item.grams ? p.grams / item.grams : 0;
    const itemNet = ((item.price || 0) - (item.discount || 0)) * share;
    return { line: p.line, sku: item.sku, strain: item.strain, grams: p.grams, refund: money(itemNet * ratio) };
  });
  return { lines, refundAmount: money(lines.reduce((s, l) => s + l.refund, 0)) };
}

function round(n) { return Math.round(n * 100) / 100; }

// Checks the reason is usable. Returns an error string or null.
function reasonError(reason) {
  const r = String(reason || '').trim();
  if (r.length < REASON_MIN || r.length > REASON_MAX) return `Give a reason of ${REASON_MIN} to ${REASON_MAX} characters`;
  return null;
}

module.exports = { computeReturn, returnedByLine, reasonError };
