// Customer duplicate detection and merge. Pure functions: the server applies the result.

const digits = s => String(s || '').replace(/\D/g, '');
const normName = s => String(s || '').toLowerCase().replace(/[^a-z]/g, '');

// Two customers are likely duplicates when their phone digits match (last 7 digits, to ignore
// country or area-code formatting), or when their names match after removing spaces and punctuation.
function findDuplicates(customers) {
  const groups = new Map();
  const add = (key, c) => {
    if (!key) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  };
  customers.forEach(c => {
    const phone = digits(c.phone);
    add('phone:' + phone.slice(-7), c);
  });
  const byPhone = new Map();
  for (const [key, list] of groups) if (list.length > 1 && key !== 'phone:') byPhone.set(key, list);

  const byName = new Map();
  customers.forEach(c => {
    const n = normName(c.name);
    if (!n) return;
    if (!byName.has(n)) byName.set(n, []);
    byName.get(n).push(c);
  });
  const nameGroups = [...byName.values()].filter(l => l.length > 1);

  const result = [];
  const seen = new Set();
  for (const list of [...byPhone.values(), ...nameGroups]) {
    const ids = list.map(c => c.id).sort((a, b) => a - b);
    const sig = ids.join(',');
    if (seen.has(sig)) continue;
    seen.add(sig);
    const reason = byPhone.has('phone:' + digits(list[0].phone).slice(-7)) ? 'Same phone number' : 'Same name';
    result.push({ reason, customers: list.map(c => ({ id: c.id, name: c.name, phone: c.phone, loyaltyPoints: c.loyaltyPoints, lastVisit: c.lastVisit })) });
  }
  return result;
}

// Returns the merged record and what changes, without touching anything. Caller applies it.
function planMerge(keep, drop) {
  const pastPurchases = [...new Set([...(keep.pastPurchases || []), ...(drop.pastPurchases || [])])];
  const loyaltyPoints = (keep.loyaltyPoints || 0) + (drop.loyaltyPoints || 0);
  const lastVisit = [keep.lastVisit, drop.lastVisit].filter(Boolean).sort().pop() || null;
  return {
    merged: { ...keep, pastPurchases, loyaltyPoints, lastVisit },
    summary: {
      keepId: keep.id,
      removeId: drop.id,
      pointsCombined: loyaltyPoints,
      purchasesCombined: pastPurchases.length,
      lastVisit,
    },
  };
}

module.exports = { findDuplicates, planMerge };
