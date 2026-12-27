function daysSince(iso, now = Date.now()) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((now - t) / 86400000));
}

function firstName(name) {
  return String(name || 'There').trim().split(/\s+/)[0] || 'There';
}

// audience: strain (bought this), lapsed (bought it, quiet 30+ days), flower (any past flower purchase)
function matchBuyers(strain, customers, audience = 'strain', now = Date.now()) {
  const want = String(strain || '');
  return (customers || []).flatMap((c) => {
    const buys = Array.isArray(c.pastPurchases) ? c.pastPurchases : [];
    const bought = buys.includes(want);
    const days = daysSince(c.lastVisit, now);
    let ok = false;
    if (audience === 'lapsed') ok = bought && days != null && days >= 30;
    else if (audience === 'flower') ok = buys.length > 0;
    else ok = bought;
    if (!ok) return [];
    const when = days == null ? '' : `, ${days} days ago`;
    return [{
      id: c.id,
      name: c.name,
      days,
      line: `${firstName(c.name)}, ${want} is on special today. You bought it before${when}.`,
    }];
  }).sort((a, b) => (b.days || 0) - (a.days || 0));
}

// Specials and campaigns go out in daytime store hours only, so nobody is texted or emailed late at night.
const SEND_FROM_HOUR = 9;
const SEND_UNTIL_HOUR = 21;
function storeHour(tz, now = Date.now()) {
  const h = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hour12: false }).format(new Date(now));
  return Number(h) % 24;
}
function inSendWindow(tz, now = Date.now()) {
  const h = storeHour(tz, now);
  return h >= SEND_FROM_HOUR && h < SEND_UNTIL_HOUR;
}

// audience tag: customers who bought any strain that carries this tag (for example "sedating hybrid").
function matchBuyersForTag(tag, strains, customers, now = Date.now()) {
  const wanted = new Set((strains || []).map(String));
  return (customers || []).flatMap((c) => {
    const buys = Array.isArray(c.pastPurchases) ? c.pastPurchases : [];
    const hit = buys.find(b => wanted.has(b));
    if (!hit) return [];
    const days = daysSince(c.lastVisit, now);
    const when = days == null ? '' : `, ${days} days ago`;
    return [{
      id: c.id,
      name: c.name,
      days,
      line: `${firstName(c.name)}, ${tag} is on special today. You bought ${hit} before${when}.`,
    }];
  }).sort((a, b) => (b.days || 0) - (a.days || 0));
}

function dealsReport(inventory, campaigns) {
  const specials = (campaigns || []).filter((c) => c.kind === 'history-special');
  const covered = new Set(specials.map((c) => c.strain));
  const sitting = (inventory || []).filter((i) => {
    const cleared = !i.labResult || i.labResult === 'Pass';
    return cleared && !covered.has(i.strain);
  }).map((i) => ({
    id: i.id,
    sku: i.sku,
    strain: i.strain,
    grams: i.quantity,
  }));
  return {
    reached: specials.reduce((n, c) => n + ((c.reached || []).length), 0),
    redeemed: specials.reduce((n, c) => n + ((c.redeemed || []).length), 0),
    revenue: specials.reduce((n, c) => n + ((c.redeemed || []).length * (Number(c.price) || 0)), 0),
    specials: specials.map((c) => ({
      id: c.id,
      strain: c.strain,
      price: c.price,
      was: c.was,
      reached: (c.reached || []).length,
      redeemed: (c.redeemed || []).length,
    })),
    sitting,
  };
}

module.exports = { daysSince, matchBuyers, matchBuyersForTag, inSendWindow, storeHour, SEND_FROM_HOUR, SEND_UNTIL_HOUR, dealsReport };
