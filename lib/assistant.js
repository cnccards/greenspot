// Native store assistant. It answers owner questions from ONE store's own data, using built-in rules.
// No outside AI service is called. Nothing leaves the server, and customer names are never included.
// A later AI provider can be added behind `ask` (see AI_PROVIDER in docs); until then this is the only answer path.

const { reorderSuggestions } = require('./reports');

const DAY = 86400000;
const money = n => '$' + (Number(n) || 0).toFixed(2);
const grams = n => (Math.round((Number(n) || 0) * 10) / 10) + ' g';
const { dayOf } = require('./storeday');
const sameDay = (a, b) => dayOf(a) === dayOf(b);

function reorderDraft({ stock, orders, now = new Date() }) {
  const rows = reorderSuggestions(stock, orders, { now }).filter(r => r.status !== 'hold' && r.suggestedGrams > 0);
  const lines = rows.map(r => `${r.strain} (${r.sku || 'no SKU'}): order ${grams(r.suggestedGrams)}. On hand ${grams(r.onHand)}, selling about ${grams(r.gramsPerDay)} a day.`);
  const text = rows.length
    ? ['Reorder draft (for review, not sent to anyone):', '', ...lines, '', 'Check each quantity before you send it to a grower or distributor.'].join('\n')
    : 'Nothing needs a reorder right now. Every lot with sales has enough cover for 30 days.';
  return { lines, text, count: rows.length };
}

function topSellers({ orders, now, days = 30 }) {
  const since = now.getTime() - days * DAY;
  const totals = new Map();
  orders.filter(o => o.status === 'completed' && new Date(o.createdAt).getTime() >= since).forEach(o =>
    (o.items || []).forEach(i => totals.set(i.strain, (totals.get(i.strain) || 0) + (Number(i.grams) || 0))));
  return [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([strain, g]) => `${strain}: ${grams(g)} sold`);
}

// A win-back email for customers who have not visited lately. Draft only: it counts people but never includes names,
// and nothing is sent. Staff must confirm each customer agreed to marketing before any send.
function campaignDraft({ customers = [], topStrain = null, now = new Date(), days = 30 }) {
  const cutoff = now.getTime() - days * DAY;
  // Only customers who opted in to marketing are counted. Nobody else gets a draft.
  const lapsed = customers.filter(c => c.marketingOptIn === true && (!c.lastVisit || new Date(c.lastVisit).getTime() < cutoff));
  const subject = 'We miss you at the store';
  const body = [
    'Hi there,',
    '',
    `It has been a while since your last visit. ${topStrain ? topStrain + ' is back in stock' : 'New products are in stock'}, and we would love to see you.`,
    '',
    'Order pickup online, then come by when it suits you. Adult-use, 21+. ID required at pickup.',
    '',
    'To stop these emails, tell us at the store or reply to this message.',
  ].join('\n');
  return { count: lapsed.length, subject, body, text: `Subject: ${subject}\n\n${body}\n\nDraft only. Nothing was sent. Confirm each customer agreed to marketing before you send.` };
}

function ask({ question = '', stock = [], orders = [], store = {}, suggestions = [], customers = [], now = new Date(), extras = {} } = {}) {
  const q = String(question).toLowerCase();
  const has = re => re.test(q);

  // Things the assistant does not do. It never sends a message, posts, or changes a price.
  if (has(/\b(send|email|emails|text|texts|sms|post|tweet|message|blast)\b/) && has(/\b(customer|customers|shopper|shoppers|everyone|people|them|coupon|list)\b/) && !has(/campaign|win back|win-back|draft|come back/)) {
    return { answer: 'I cannot send messages. I can draft a win-back email for you to review. Nothing is sent from here.', lines: ['Try: "Draft a win-back email"'] };
  }
  if (has(/campaign|win back|win-back|email customers|marketing|come back/)) {
    const top = topSellers({ orders, now, days: 30 })[0];
    const topStrain = top ? top.split(':')[0] : null;
    const d = campaignDraft({ customers, topStrain, now });
    const why = d.count ? '' : ' Nobody is in the list yet: a customer must opt in to marketing before they get this email.';
    return { answer: `${d.count} opted-in customer(s) have not visited in 30 days. I drafted a win-back email (not sent).${why}`, lines: [], draft: d.text };
  }
  if (has(/draft|purchase order|order more|what to buy|buy from/)) {
    const d = reorderDraft({ stock, orders, now });
    return { answer: d.count ? `I drafted ${d.count} reorder line(s). Review before you send it.` : d.text, lines: d.lines, draft: d.text };
  }
  if (has(/drawer|cash|float|deposit|bank|counted|count/) && !has(/stock|inventory/)) {
    const c = extras.cash || { expected: '$0.00', salesCount: 0 };
    return { answer: `Cash sales today: ${c.expected} from ${c.salesCount} sale(s), before your opening float. Count the drawer on the Cash close card; it adds the float for you.`, lines: [] };
  }
  if (has(/\btax|tax rate|sales tax|excise/)) {
    const r = extras.rules || {};
    const rate = typeof r.taxRate === 'number' ? (Math.round(r.taxRate * 1000) / 10) + '%' : 'not set';
    return { answer: `Tax rate: ${rate}${r.verified ? ', confirmed by Green Spot' : ', not confirmed yet. Green Spot must confirm it before sales open'}.`, lines: [] };
  }
  if (has(/\bopen\b|hours|closing|close time|tonight|closed/)) {
    const hrs = extras.hoursText ? extras.hoursText.split('\n').filter(Boolean) : [];
    const status = extras.openNow === true ? 'Open right now.' : extras.openNow === false ? 'Closed right now.' : 'No hours are set yet.';
    return { answer: status, lines: hrs.length ? hrs : ['Set your hours in Settings, under Pickup hours.'] };
  }
  if (has(/reorder|low|running out|restock|cover|days left/)) {
    const d = reorderDraft({ stock, orders, now });
    const low = reorderSuggestions(stock, orders, { now }).filter(r => r.status === 'reorder_now').map(r => `${r.strain}: about ${Math.round(r.daysLeft)} day(s) left`);
    return { answer: low.length ? `${low.length} lot(s) need a reorder soon.` : 'No lot is running out in the next 3 weeks.', lines: low.length ? low : d.lines.slice(0, 5) };
  }
  if (has(/customer|segment|group|lapsed|inactive|best customer|regular|visit/)) {
    const g = require('./segments').segments({ customers, now });
    return { answer: `${g.total} customer(s). ${g.activeLast30} visited in the last 30 days, ${g.lapsed60} have not visited in 60 days, ${g.neverVisited} never visited. ${g.marketingOptIn} opted in to marketing.`, lines: [] };
  }
  if (has(/today|tonight|this morning|so far/)) {
    const todays = orders.filter(o => o.status === 'completed' && sameDay(new Date(o.createdAt), now));
    const total = todays.reduce((s, o) => s + (Number(o.subtotal) || 0), 0);
    return { answer: `${todays.length} completed sale(s) today, ${money(total)} before tax.`, lines: [] };
  }
  if (has(/best|top|sell|sold|popular|moving/)) {
    const days = has(/week/) ? 7 : 30;
    const top = topSellers({ orders, now, days });
    const label = days === 7 ? 'the last 7 days' : 'the last 30 days';
    return { answer: top.length ? `Top sellers in ${label}:` : `No completed sales in ${label} yet.`, lines: top };
  }
  if (has(/lab|hold|pending|failed|cleared|cannot sell|can't sell/)) {
    const held = stock.filter(l => l.labResult && l.labResult !== 'Pass').map(l => `${l.strain}: lab result ${l.labResult}`);
    const cleared = stock.filter(l => (!l.labResult || l.labResult === 'Pass') && l.quantity > 0).length;
    return { answer: `${cleared} lot(s) are cleared for sale. ${held.length} lot(s) are held.`, lines: held };
  }
  if (has(/menu|shop|categor|public/)) {
    const ready = stock.filter(l => l.labResult === 'Pass' && l.quantity > 0);
    const noCat = ready.filter(l => !l.menuCategory).map(l => `${l.strain}: no shop category yet`);
    return { answer: `${ready.length} product(s) are on the public menu. ${noCat.length} still need a shop category.`, lines: noCat };
  }
  if (has(/deal|special|promo|discount/)) {
    const count = (store.deals || []).length;
    return { answer: `${count} deal(s) are set for the menu.`, lines: suggestions.slice(0, 5) };
  }
  if (has(/stock|inventory|on hand|how much|have/)) {
    const lots = stock.filter(l => l.quantity > 0);
    const total = lots.reduce((s, l) => s + (Number(l.quantity) || 0), 0);
    return { answer: `${lots.length} lot(s) in stock, ${grams(total)} in total.`, lines: lots.slice(0, 5).map(l => `${l.strain}: ${grams(l.quantity)}`) };
  }
  return {
    answer: 'I can answer questions about this store\'s sales, stock, customers, cash, tax, and hours. Try one of these:',
    lines: ['What sold best this month?', 'What is running low?', 'Draft a reorder', 'How many sales today?', 'How much cash should be in the drawer?', 'What is my tax rate?', 'Are we open right now?', 'Which lots are on hold for the lab?'],
  };
}

// Purchase order moves: draft -> sent or cancelled; sent -> received or cancelled. Nothing else.
const PO_NEXT = { draft: ['sent', 'cancelled'], sent: ['received', 'cancelled'] };
const canMovePo = (from, to) => (PO_NEXT[from] || []).includes(to);

module.exports = { ask, reorderDraft, canMovePo, campaignDraft };
