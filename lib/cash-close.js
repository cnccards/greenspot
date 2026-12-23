// End-of-day cash count. Staff count the cash drawer; Green Spot compares it with
// the cash sales recorded for that day and keeps the result in the compliance record.
// Only cash counts here. Debit and ACH money goes to the bank, not the drawer.

// A difference of up to this many dollars is treated as rounding, not a problem.
const TOLERANCE = 2;

const { cashPortion } = require('./split');

const money = n => Math.round((Number(n) || 0) * 100) / 100;

// Cash sales that were completed on the given day (YYYY-MM-DD), for one store.
function expectedCash(orders, storeId, date, returns = []) {
  // A split sale counts only its cash part. A sale with no cash part does not count as a cash sale.
  const sales = (orders || []).filter(o =>
    o.status === 'completed' &&
    (storeId == null || o.storeId === storeId) &&
    String(o.createdAt || '').slice(0, 10) === date && cashPortion(o) > 0);
  // Cash refunded on this day for returns that day comes out of the drawer.
  const refunded = (returns || []).filter(r =>
    r.refundMethod === 'cash' && (storeId == null || r.storeId === storeId) && r.date === date)
    .reduce((sum, r) => sum + (Number(r.refundAmount) || 0), 0);
  return { expected: money(sales.reduce((sum, o) => sum + cashPortion(o), 0) - refunded), salesCount: sales.length };
}

// Compare what was counted with what should be there.
function varianceResult(expected, counted) {
  const diff = money(counted - expected);
  let status = 'balanced';
  if (Math.abs(diff) > TOLERANCE) status = diff < 0 ? 'short' : 'over';
  else if (diff !== 0) status = 'within_tolerance';
  return { expected: money(expected), counted: money(counted), difference: diff, status, needsNote: status === 'short' || status === 'over' };
}

// Validate a count from staff. Returns { error } or { counted }.
function parseCount(raw) {
  if (raw === '' || raw === null || raw === undefined) return { error: 'Enter the cash you counted' };
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return { error: 'The count must be a number, zero or more' };
  if (n > 1000000) return { error: 'That count is too large. Check the number.' };
  return { counted: money(n) };
}

module.exports = { expectedCash, varianceResult, parseCount, TOLERANCE };
