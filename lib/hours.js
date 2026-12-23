// Store hours and pickup times. Hours are entered as plain text, one line per day:
//   Mon 09:00-21:00
//   Sun closed
// Days not listed are closed. Times are the store's own local time (store.timezone).
// Overnight hours (closing after midnight) are not supported yet; they are refused with a clear message.

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DEFAULT_TZ = 'America/Detroit';
const SLOT_MINUTES = 30;
const LEAD_MINUTES = 30;
const WINDOW_DAYS = 7;

function validTimezone(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (e) { return false; }
}

const toMinutes = hhmm => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const fromMinutes = n => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

// Returns { error } or { hours }. hours is an array: 7 weekly entries { day, open, close } (open/close null when closed),
// then any dated closures as { date: 'YYYY-MM-DD', closed: true } (for example a holiday: "2026-12-25 closed").
function parseHoursText(text) {
  const lines = String(text || '').split('\n').map(l => l.trim()).filter(Boolean);
  const weeklyLines = lines.filter(l => !/^\d{4}-\d{2}-\d{2}\s/.test(l));
  const dateLines = lines.filter(l => /^\d{4}-\d{2}-\d{2}\s/.test(l));
  if (weeklyLines.length > 7) return { error: 'Enter at most one line per day' };
  if (dateLines.length > 30) return { error: 'Enter at most 30 dated closures' };
  const hours = DAY_NAMES.map((_, day) => ({ day, open: null, close: null }));
  const seenDates = new Set();
  for (const line of dateLines) {
    const m = line.match(/^(\d{4}-\d{2}-\d{2})\s+closed$/i);
    if (!m) return { error: `Could not read "${line}". Write a closure as "2026-12-25 closed".` };
    const d = new Date(m[1] + 'T12:00:00Z');
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== m[1]) return { error: `${m[1]} is not a real date` };
    if (seenDates.has(m[1])) return { error: `${m[1]} is listed more than once` };
    seenDates.add(m[1]);
    hours.push({ date: m[1], closed: true });
  }
  const seen = new Set();
  for (const line of weeklyLines) {
    const m = line.match(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\s+(closed|(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2}))$/i);
    if (!m) return { error: `Could not read "${line}". Write it like "Mon 09:00-21:00" or "Sun closed".` };
    const day = DAY_NAMES.findIndex(d => d.toLowerCase() === m[1].toLowerCase());
    if (seen.has(day)) return { error: `${DAY_NAMES[day]} is listed more than once` };
    seen.add(day);
    if (m[2].toLowerCase() === 'closed') continue;
    const open = m[3].padStart(5, '0'), close = m[4].padStart(5, '0');
    const [oh, om] = open.split(':').map(Number), [ch, cm] = close.split(':').map(Number);
    if (oh > 23 || ch > 23 || om > 59 || cm > 59) return { error: `${line}: times must be between 00:00 and 23:59` };
    if (toMinutes(close) <= toMinutes(open)) return { error: `${DAY_NAMES[day]}: the closing time must be after the opening time. Overnight hours are not supported yet.` };
    hours[day] = { day, open, close };
  }
  return { hours };
}

function hoursToText(hours) {
  if (!Array.isArray(hours)) return '';
  const weekly = hours.filter(h => h.day !== undefined).map(h => `${DAY_NAMES[h.day]} ${h.open && h.close ? `${h.open}-${h.close}` : 'closed'}`);
  const dated = hours.filter(h => h.date).map(h => `${h.date} closed`);
  return [...weekly, ...dated].join('\n');
}

const hasHours = hours => Array.isArray(hours) && hours.some(h => h.day !== undefined && h.open && h.close);
const hasClosures = hours => Array.isArray(hours) && hours.some(h => h.date);

// The calendar date (YYYY-MM-DD) of a moment in the store's time zone.
function dateKey(date, tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz || DEFAULT_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

// Local day (0 = Sunday) and minutes since midnight for a moment in a store's timezone.
function localParts(date, tz) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz || DEFAULT_TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const get = type => parts.find(p => p.type === type).value;
  return { day: DAY_NAMES.indexOf(get('weekday')), minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

function isOpenAt(hours, date, tz) {
  if (!hasHours(hours)) return true;
  const key = dateKey(date, tz);
  if (hours.some(x => x.date === key)) return false; // a dated closure, such as a holiday
  const { day, minutes } = localParts(date, tz);
  const h = hours.find(x => x.day === day);
  return !!(h && h.open && h.close && minutes >= toMinutes(h.open) && minutes < toMinutes(h.close));
}

// Pickup slots: every 30 minutes the store is open, from at least 30 minutes from now, up to 7 days ahead.
// opts.capacity: most pickups allowed in one slot; opts.taken: { ISO time: pickups already booked }. Full slots are left out.
function pickupSlots(hours, tz, now, opts = {}) {
  if (!hasHours(hours)) return [];
  const step = SLOT_MINUTES * 60000;
  const first = Math.ceil((now.getTime() + LEAD_MINUTES * 60000) / step) * step;
  const last = now.getTime() + WINDOW_DAYS * 24 * 3600000;
  const label = new Intl.DateTimeFormat('en-US', { timeZone: tz || DEFAULT_TZ, weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const slots = [];
  for (let t = first; t <= last; t += step) {
    const at = new Date(t);
    if (!isOpenAt(hours, at, tz)) continue;
    const key = at.toISOString();
    if (opts.capacity && ((opts.taken || {})[key] || 0) >= opts.capacity) continue;
    slots.push({ at: key, label: label.format(at) });
  }
  return slots;
}

// Returns an error string, or null when the time is one of the store's pickup slots.
function validPickup(hours, tz, iso, now, opts = {}) {
  if (!hasHours(hours)) return null;
  const want = new Date(iso);
  if (Number.isNaN(want.getTime())) return 'Pick a valid pickup time';
  const ok = pickupSlots(hours, tz, now, opts).some(s => s.at === want.toISOString());
  return ok ? null : 'That pickup time is not open or is already full. Choose another time from the list.';
}

// A pickup time as the store reads it, e.g. "Wed 10:30 AM".
function formatPickup(iso, tz) {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz || DEFAULT_TZ, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}

module.exports = { hasClosures, dateKey, formatPickup, DAY_NAMES, DEFAULT_TZ, validTimezone, parseHoursText, hoursToText, hasHours, isOpenAt, pickupSlots, validPickup };
