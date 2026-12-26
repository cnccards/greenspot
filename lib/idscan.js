const { dayOf, DEFAULT_TZ } = require('./storeday');
// Reads a driver's licence scanned from its barcode (PDF417, AAMVA format). A keyboard-style scanner types
// the text in, so this works with any USB scanner. Only what the age check needs is kept: the age, the state,
// the expiry date and the last four characters of the licence number. Names and the full date of birth are not kept.

const pad = n => String(n).padStart(2, '0');

function isoDate(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
}

// AAMVA dates are eight digits, either MMDDYYYY (US) or CCYYMMDD. Try US order first.
function parseAamvaDate(s) {
  if (!/^\d{8}$/.test(s || '')) return null;
  return isoDate(Number(s.slice(4)), Number(s.slice(0, 2)), Number(s.slice(2, 4)))
    || isoDate(Number(s.slice(0, 4)), Number(s.slice(4, 6)), Number(s.slice(6, 8)));
}

// Age in whole years on the store's calendar day. Using the UTC day would count a shopper as a year older
// on the evening before their birthday in Michigan.
function fullYears(dob, on, tz = DEFAULT_TZ) {
  const [y, m, d] = dob.split('-').map(Number);
  const [oy, om, od] = dayOf(on, tz).split('-').map(Number);
  let age = oy - y;
  const birthdayPassed = om > m || (om === m && od >= d);
  if (!birthdayPassed) age -= 1;
  return age;
}

const UNREADABLE = 'We could not read that ID. Scan it again, or check the ID by hand and try later.';

function parseId(raw, now = new Date()) {
  // Scanners can send control characters between fields. Turn them into line breaks.
  const text = String(raw || '').replace(/[^\x20-\x7e\n\r]/g, '\n');
  const fields = {};
  for (const line of text.split(/[\n\r]+/)) {
    const code = line.slice(0, 3);
    if (/^D[A-Z]{2}$/.test(code)) fields[code] = line.slice(3).trim();
  }
  // The licence number often sits on the header line, after the subfile marker, so look for it anywhere.
  if (!fields.DAQ) {
    const m = text.match(/DAQ([^\n\r]+)/);
    if (m) fields.DAQ = m[1].trim();
  }
  const dob = parseAamvaDate(fields.DBB);
  const expires = parseAamvaDate(fields.DBA);
  const state = /^[A-Z]{2}$/.test(fields.DAJ || '') ? fields.DAJ : null;
  if (!fields.DCS || !fields.DAC || !dob || !expires || !state || !fields.DAQ) return { ok: false, error: UNREADABLE };
  const today = dayOf(now, DEFAULT_TZ);
  if (expires < today) return { ok: false, error: 'This ID has expired. Ask for a valid ID.' };
  return { ok: true, state, expires, age: fullYears(dob, now), licenseLast4: fields.DAQ.slice(-4) };
}

module.exports = { parseId, parseAamvaDate, fullYears };
