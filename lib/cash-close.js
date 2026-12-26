const { dayOf } = require('./storeday');
// End-of-day cash count. Staff count the cash drawer; Green Spot compares it with
// the cash sales recorded for that day and keeps the result in the compliance record.
// Only cash counts here. Debit and ACH money goes to the bank, not the drawer.

// A difference of up to this many dollars is treated as rounding, not a problem.
const TOLERANCE = 2;

const { cashPortion } = require('./split');

const money = n => Math.round((Number(n) || 0) * 100) / 100;

// Cash sales that were completed on the given day (YYYY-MM-DD), for one store.
// giftSales: cash paid for gift cards issued on the day, as { storeId, date, amount }. The money goes into the drawer.
// tz: the store's own time zone, so a sale is counted on the store's day, not Michigan's.
function expectedCash(orders, storeId, date, returns = [], openingFloat = 0, giftSales = [], tz = undefined) {
  // A split sale counts only its cash part. A sale with no cash part does not count as a cash sale.
  const sales = (orders || []).filter(o =>
    o.status === 'completed' &&
    (storeId == null || o.storeId === storeId) &&
    dayOf(o.createdAt, tz) === date && cashPortion(o) > 0);
  // Cash refunded on this day for returns that day comes out of the drawer.
  const refunded = (returns || []).filter(r =>
    r.refundMethod === 'cash' && (storeId == null || r.storeId === storeId) && r.date === date)
    .reduce((sum, r) => sum + (Number(r.refundAmount) || 0), 0);
  // The drawer starts with the float the owner left in it. Count the float too, so it is not reported as extra cash.
  const float = money(openingFloat);
  const giftCash = (giftSales || []).filter(g => (storeId == null || g.storeId === storeId) && g.date === date)
    .reduce((sum, g) => sum + (Number(g.amount) || 0), 0);
  return { expected: money(float + sales.reduce((sum, o) => sum + cashPortion(o), 0) + giftCash - refunded), salesCount: sales.length };
}

// Compare what was counted with what should be there.
function varianceResult(expected, counted) {
  const diff = money(counted - expected);
  let status = 'balanced';
  if (Math.abs(diff) > TOLERANCE) status = diff < 0 ? 'short' : 'over';
  else if (diff !== 0) status = 'within_tolerance';
  return { expected: money(expected), counted: money(counted), difference: diff, status, needsNote: status === 'short' || status === 'over' };
}

// Validate the opening float. Empty means none. Returns { error } or { floatAmount }.
function parseFloat_(raw) {
  if (raw === '' || raw === null || raw === undefined) return { floatAmount: 0 };
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return { error: 'The opening float must be a number, zero or more' };
  if (n > 100000) return { error: 'That opening float is too large. Check the number.' };
  return { floatAmount: money(n) };
}

// Validate a count from staff. Returns { error } or { counted }.
function parseCount(raw) {
  if (raw === '' || raw === null || raw === undefined) return { error: 'Enter the cash you counted' };
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return { error: 'The count must be a number, zero or more' };
  if (n > 1000000) return { error: 'That count is too large. Check the number.' };
  return { counted: money(n) };
}

module.exports = { expectedCash, varianceResult, parseCount, parseFloat_, TOLERANCE };
