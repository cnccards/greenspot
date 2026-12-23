// Split payments at the register: one sale paid by more than one method (for example cash plus a card).
// Each part is one method with an amount. Card and bank parts carry the approval code the store's terminal printed.
// The parts must add up to the sale total to the cent. Nothing is recorded until they do.

const SPLIT_METHODS = ['cash', 'pin_debit', 'ach'];
const money = n => Math.round(Number(n) * 100) / 100;

// One part may have amount 'rest': it takes whatever the sale total leaves after the other parts (see resolveRest).
// Returns { error } or { parts } where each part is { method, amount, approvalCode }.
function normalizeSplits(splits) {
  if (!Array.isArray(splits) || splits.length < 2) return { error: 'A split payment needs at least two payment parts. Use one payment method for a single payment.' };
  if (splits.length > 4) return { error: 'Use at most four payment parts on one sale' };
  const seen = new Set();
  const parts = [];
  let rests = 0;
  for (const raw of splits) {
    const method = raw && raw.method;
    if (!SPLIT_METHODS.includes(method)) return { error: `Each part needs a method: ${SPLIT_METHODS.join(', ')}` };
    if (seen.has(method)) return { error: `${method} is listed twice. Combine those amounts into one part.` };
    seen.add(method);
    const isRest = raw.amount === 'rest';
    if (isRest) rests++;
    const amount = isRest ? null : money(raw.amount);
    if (!isRest && !(amount > 0)) return { error: 'Each part needs an amount above zero' };
    const part = { method, amount, approvalCode: null, rest: isRest, tendered: null };
    if (method === 'cash' && raw.tendered !== undefined && raw.tendered !== null && raw.tendered !== '') {
      const tendered = money(raw.tendered);
      if (!(tendered > 0)) return { error: 'Cash received must be more than zero' };
      part.tendered = tendered;
    }
    if (method !== 'cash') {
      const code = String(raw.approvalCode || '').trim().toUpperCase();
      if (!/^[A-Z0-9]{4,12}$/.test(code)) return { error: `Enter the approval code for the ${method.replace('_', ' ')} part.` };
      part.approvalCode = code;
    }
    parts.push(part);
  }
  if (rests > 1) return { error: 'Only one part can take the rest of the total' };
  return { parts };
}

// Fills in the 'rest' part from the sale total. Returns { error } or { parts } with every amount set.
function resolveRest(parts, total) {
  const t = money(total);
  const others = parts.filter(p => !p.rest).reduce((s, p) => s + p.amount, 0);
  const out = parts.map(p => p.rest ? { ...p, amount: money(t - others) } : p);
  if (out.some(p => p.rest && !(p.amount > 0))) return { error: `The other parts already add up to $${money(others).toFixed(2)}, which is not less than the sale total of $${t.toFixed(2)}.` };
  return { parts: out };
}

// Checks the parts add up to the sale total. Returns an error string or null.
function splitMatchesTotal(parts, total) {
  const sum = money(parts.reduce((s, p) => s + p.amount, 0));
  if (Math.abs(sum - money(total)) > 0.005) return `The payment parts add to $${sum.toFixed(2)} but the sale totals $${money(total).toFixed(2)}.`;
  return null;
}

// How much of one sale went into the cash drawer.
function cashPortion(order) {
  if (!order || order.status !== 'completed') return 0;
  if (order.paymentMethod === 'cash') return money(order.total) || 0;
  if (order.paymentMethod === 'split') {
    const parts = (order.payment && order.payment.splits) || [];
    return money(parts.filter(p => p.method === 'cash').reduce((s, p) => s + (Number(p.amount) || 0), 0));
  }
  return 0;
}

// Splits one sale's revenue across the payment methods it used. A split sale is spread across its parts in proportion.
function methodShares(order, revenue) {
  const r = money(revenue) || 0;
  if (order.paymentMethod !== 'split') return [{ method: order.paymentMethod || 'unknown', amount: r }];
  const parts = (order.payment && order.payment.splits) || [];
  const total = parts.reduce((s, p) => s + (Number(p.amount) || 0), 0);
  if (!total) return [{ method: 'split', amount: r }];
  return parts.map(p => ({ method: p.method, amount: money(r * (Number(p.amount) || 0) / total) }));
}

module.exports = { SPLIT_METHODS, normalizeSplits, resolveRest, splitMatchesTotal, cashPortion, methodShares };
