// A shadow trail: the store keeps its current register. Each day they upload that day's sales.
// Green Spot only says what it would have done. It does not change a sale, and it does not invent money saved.

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function datesFrom(start, end) {
  const out = [];
  if (!start || !end || start > end) return out;
  let day = start;
  while (day <= end && out.length < 40) {
    out.push(day);
    day = addDays(day, 1);
  }
  return out;
}

function openTrail(days, startedOn) {
  const n = Number(days);
  if (n !== 7 && n !== 14) return { error: 'Choose a 7-day or a 14-day trail' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(startedOn || ''))) return { error: 'The start date is not a real day' };
  return { days: n, startedOn, endsOn: addDays(startedOn, n - 1) };
}

const HELP = [
  { id: 'id', test: i => i.kind === 'block' && /ID check/.test(i.reason), title: 'Sales with no ID check', say: 'Green Spot would have stopped the sale until an ID was checked.' },
  { id: 'unknown', test: i => i.kind === 'block' && /not in our stock/.test(i.reason), title: 'Sales of products not on the stock list', say: 'Green Spot would not ring a product that is not in this store’s stock.' },
  { id: 'lab', test: i => i.kind === 'block' && /would not sell/.test(i.reason) && !/not in our stock/.test(i.reason), title: 'Sales of lots that have not passed', say: 'Green Spot would not sell a lot whose lab result is not Pass.' },
  { id: 'tax', test: i => /Tax collected/.test(i.reason), title: 'Tax that does not match the confirmed rate', say: 'These lines do not match the tax rate confirmed for this store. Check the first few by hand. This is not a fine and not money saved.' },
  { id: 'limit', test: i => /purchase limit/.test(i.reason), title: 'Sales over the purchase limit', say: 'Green Spot would have flagged these before the sale closed.' },
  { id: 'medical', test: i => /Medical sale/.test(i.reason), title: 'Medical sales the file cannot prove', say: 'The registry check is not in this file. Green Spot would still ask for it at the register.' },
  { id: 'nolab', test: i => /No lab result/.test(i.reason), title: 'Sales with no lab result on file', say: 'Green Spot would hold the sale until a lab result is on the lot.' },
];

const money = n => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function trailBrief({ trail, uploads = [], today }) {
  if (!trail) return { error: 'Start a 7-day or a 14-day trail first' };
  const inWindow = uploads.filter(u => u.day >= trail.startedOn && u.day <= trail.endsOn && u.day !== 'no date');
  const byDay = new Map();
  inWindow.forEach(u => byDay.set(u.day, u));
  const covered = [...byDay.keys()].sort();
  const through = today && today < trail.endsOn ? today : trail.endsOn;
  const missing = datesFrom(trail.startedOn, through).filter(d => !byDay.has(d));
  const items = covered.flatMap(d => (byDay.get(d).items) || []);
  const sales = covered.reduce((n, d) => n + Number((byDay.get(d).totals || {}).sales) || 0, 0);
  const revenue = Math.round(covered.reduce((n, d) => n + (Number((byDay.get(d).totals || {}).revenue) || 0), 0) * 100) / 100;
  const helps = HELP.map(h => {
    const hits = items.filter(h.test);
    if (!hits.length) return null;
    return { id: h.id, title: h.title, count: hits.length, say: h.say };
  }).filter(Boolean);
  const need = trail.days === 14 ? 8 : 5;
  const ended = !!today && today > trail.endsOn;
  const readyToShow = covered.length >= need || (ended && covered.length >= 3);
  let status = 'running';
  if (ended && !readyToShow) status = 'short';
  else if (readyToShow) status = 'ready';
  const dayWord = n => `${n} day${n === 1 ? '' : 's'}`;
  const headline = status === 'ready'
    ? `Ready to show. ${dayWord(covered.length)} of their register, checked against Green Spot. Nothing on their register was changed.`
    : status === 'short'
      ? `The window ended with only ${dayWord(covered.length)}. Ask for the missing files before you use this in a meeting.`
      : `In progress. ${covered.length} of ${trail.days} days are in. This is not the brief to leave behind yet.`;
  const lines = [
    headline,
    `${sales} sale line${sales === 1 ? '' : 's'} on the days in this trail, ${money(revenue)} on those lines.`,
    missing.length ? `Still missing: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ', and more' : ''}.` : 'Every day in the window so far has a file.',
    helps.length ? helps.map(h => `${h.title}: ${h.count}. ${h.say}`).join('\n') : 'Nothing in these files is a place Green Spot would have stepped in. Say that. Do not invent a gap.',
    'This trail does not estimate fines, lost profit, or a dollar amount saved.',
  ];
  return {
    status, readyToShow, headline, days: trail.days, startedOn: trail.startedOn, endsOn: trail.endsOn, today,
    coveredDays: covered.length, missing, sales, revenue, helps, text: lines.join('\n'),
  };
}

module.exports = { openTrail, trailBrief, addDays };
