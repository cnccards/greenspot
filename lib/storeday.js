// The store's calendar day. Sales and counts must be grouped by the day in the store's timezone, not UTC.
// Without this, a sale at 9 PM in Michigan is filed under tomorrow on a server that runs in UTC.
const DEFAULT_TZ = process.env.STORE_TIMEZONE || 'America/Detroit';

function dayOf(value, tz = DEFAULT_TZ) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

const storeToday = (tz = DEFAULT_TZ) => dayOf(new Date(), tz);

// The store's date and clock time (HH:MM:SS) for an instant, for state logs and reports.
function localDayAndTime(value, tz = DEFAULT_TZ) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return { date: '', time: '' };
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(d);
  return { date: dayOf(d, tz), time };
}

module.exports = { dayOf, storeToday, localDayAndTime, DEFAULT_TZ };
