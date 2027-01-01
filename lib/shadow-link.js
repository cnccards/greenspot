// A shadow link is an https file the store already publishes (a sheet exported as CSV, or a direct file link).
// It is not a login to their register. Private addresses are refused so the server cannot be pointed at itself.

const { quote } = require('./pricing');
const { trailBrief } = require('./shadow-trail');

function privateAddress(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h === '::1' || h === '0.0.0.0') return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const n = m.slice(1).map(Number);
  if (n.some(x => x > 255)) return true;
  const [a, b] = n;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function linkProblem(raw) {
  let url;
  try { url = new URL(String(raw || '').trim()); } catch (e) { return 'Paste a full https link to the sales file.'; }
  if (url.protocol !== 'https:') return 'The link has to start with https.';
  if (url.username || url.password) return 'The link cannot contain a password.';
  if (url.port && url.port !== '443') return 'Use the standard https port.';
  if (privateAddress(url.hostname)) return 'That link points at a private address.';
  return null;
}

function taxGapOf(item) {
  if (/Tax collected/.test(item.reason || '') && Number.isFinite(Number(item.amount))) return Math.abs(Number(item.amount));
  const m = String(item.reason || '').match(/Tax collected \$([0-9.]+) but the store rate gives \$([0-9.]+)/);
  return m ? Math.abs(Number(m[1]) - Number(m[2])) : 0;
}

const round2 = n => Math.round(n * 100) / 100;
const money = n => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Dollars come from the lines in the file. Labor uses the minutes and the hourly cost the caller sets.
// Blocked sales are shown as exposure, not as profit.
function quantify({ trail, uploads = [], today, minutesEach = 4, hourlyCost = 28, stores = 1 }) {
  const minutes = Number(minutesEach);
  const hourly = Number(hourlyCost);
  if (!(minutes >= 1 && minutes <= 60)) return { error: 'Minutes per flagged line must be from 1 to 60' };
  if (!(hourly >= 0 && hourly <= 500)) return { error: 'Hourly cost must be from 0 to 500' };
  const brief = trailBrief({ trail, uploads, today });
  if (brief.error) return brief;
  const byDay = new Map();
  uploads.filter(u => u.day >= trail.startedOn && u.day <= trail.endsOn && u.day !== 'no date').forEach(u => byDay.set(u.day, u));
  let flags = 0, taxGap = 0, blocked = 0;
  for (const day of byDay.values()) {
    for (const item of day.items || []) {
      flags += 1;
      taxGap += taxGapOf(item);
      if (item.kind === 'block') blocked += Number(item.amount) || 0;
    }
  }
  taxGap = round2(taxGap);
  blocked = round2(blocked);
  const days = Math.max(1, brief.coveredDays);
  const annualFlags = Math.round((flags / days) * 365);
  const labor = round2(annualFlags * (minutes / 60) * hourly);
  const taxYear = round2((taxGap / days) * 365);
  const exposureYear = round2((blocked / days) * 365);
  const price = quote(stores);
  const software = price.monthly * 12;
  const quantified = round2(labor + taxYear);
  const compared = round2(quantified - software);
  const formula = `${flags} flagged line${flags === 1 ? '' : 's'} over ${brief.coveredDays} day${brief.coveredDays === 1 ? '' : 's'}, stretched to a year (${annualFlags} lines). Each line is ${minutes} minutes at ${money(hourly)} an hour. Tax that does not match, ${money(taxGap)} in this window, is stretched the same way. A year of Green Spot at list price for ${stores} store${stores === 1 ? '' : 's'} is ${money(software)}.`;
  return {
    ready: brief.readyToShow,
    status: brief.status,
    window: { days: brief.coveredDays, flags, taxGap, blockedRevenue: blocked },
    year: { labor, taxGap: taxYear, quantified, software, compared },
    exposureNote: `Lines we would have stopped add up to ${money(blocked)} in this window, about ${money(exposureYear)} if every week looked like this. That is not profit. Those sales should not have been rung.`,
    formula,
    assumptions: { minutesEach: minutes, hourlyCost: hourly, listMonthly: price.monthly },
  };
}

module.exports = { privateAddress, linkProblem, quantify, taxGapOf };
