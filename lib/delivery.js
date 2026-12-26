const { dayOf } = require('./storeday');
// Delivery runs: who took which order out, when it left, and when it was handed over.
// Address and driver name stay in the store's own delivery log. They are never written to the compliance record.

const MINUTES = (from, to) => Math.round((new Date(to) - new Date(from)) / 60000);

// The driver's name is needed on every run so the store can answer "who had this order?".
// Michigan requires each delivery employee to carry an employee identification number (Mich. Admin. Code R 420.207(7)(a)).
function validDriver(raw, rawId) {
  const name = String(raw || '').replace(/\s+/g, ' ').trim();
  if (name.length < 2) return { error: 'Enter the driver name before sending the order out' };
  if (name.length > 60) return { error: 'Driver name is too long. Use 60 characters or fewer' };
  const employeeId = String(rawId || '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,20}$/.test(employeeId)) return { error: 'Enter the driver employee ID (3 to 20 letters or numbers) before sending the order out' };
  return { driver: name, employeeId };
}

const isDeliveryFor = (o, storeId) => o.fulfilment === 'delivery' && (storeId == null || o.storeId === storeId);

// Orders out now, for the driver board.
function openRuns(orders, storeId) {
  return (orders || []).filter(o => isDeliveryFor(o, storeId) && o.status === 'out_for_delivery').map(runRow);
}

// Runs that left or were handed over on one day (YYYY-MM-DD), with a short summary.
// tz: the store's own time zone, so a run is logged on the store's day.
function deliveryLog(orders, storeId, date, tz) {
  const rows = (orders || [])
    .filter(o => isDeliveryFor(o, storeId))
    .filter(o => dayOf(o.dispatchedAt, tz) === date || dayOf(o.completedAt, tz) === date)
    .map(runRow);
  const done = rows.filter(r => r.status === 'completed');
  const times = done.map(r => r.minutes).filter(m => m != null && m >= 0);
  return {
    date,
    rows,
    summary: {
      runs: rows.length,
      handedOver: done.length,
      stillOut: rows.filter(r => r.status === 'out_for_delivery').length,
      averageMinutes: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null,
      idChecked: done.filter(r => r.idChecked).length,
    },
  };
}

function runRow(o) {
  const a = o.deliveryAddress || {};
  return {
    spotNumber: o.spotNumber,
    driver: o.driver || null,
    employeeId: o.driverEmployeeId || null,
    status: o.status,
    dispatchedAt: o.dispatchedAt || null,
    completedAt: o.completedAt || null,
    minutes: o.dispatchedAt && o.completedAt ? MINUTES(o.dispatchedAt, o.completedAt) : null,
    idChecked: !!o.idCheck,
    address: [a.line1, a.city, a.zip].filter(Boolean).join(', ') || null,
  };
}

// Michigan: the value received before a delivery leaves cannot exceed $3,000 (CRA delivery checklist).
// Source: michigan.gov/documents/mra/Marijuana_Sales_Locations_Delivery_Procedures_Checklist_691073_7.pdf
// The vehicle limit of $5,000 (Mich. Admin. Code R 420.207(7)(d)) is a driver rule, not a system rule, so it is not checked here.
const VALUE_CAP = { MI: 3000 };

function overValueCap(state, items) {
  const cap = VALUE_CAP[state];
  if (!cap) return null;
  const total = Math.round((items || []).reduce((sum, i) => sum + (Number(i.price) || 0), 0) * 100) / 100;
  return total > cap ? { error: `Michigan delivery orders over $${cap.toLocaleString('en-US')} cannot leave the store. This order is $${total.toFixed(2)}. Split it into two orders.`, total } : null;
}

// Michigan: the driver must confirm the vehicle carries no more than $5,000 of product (Mich. Admin. Code R 420.207(7)(d)).
// The system cannot count vehicle stock, so the driver's confirmation is recorded with the run.
function vehicleCheckProblem(state, body) {
  if (state !== 'MI') return null;
  if (body && body.vehicleChecked === true) return null;
  return 'Michigan delivery: confirm the vehicle carries no more than $5,000 of product before it leaves the store';
}

module.exports = { validDriver, openRuns, deliveryLog, overValueCap, vehicleCheckProblem, VALUE_CAP };
