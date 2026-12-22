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

module.exports = { daysSince, matchBuyers, dealsReport };
