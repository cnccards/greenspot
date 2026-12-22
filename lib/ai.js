// Built-in advice. It only uses this store's lots and purchase history.
// No outside model. A later provider can replace `advise`, not the screens that call it.

function cleared(lot) {
  return !lot.labResult || lot.labResult === 'Pass';
}

function buyersOf(strain, customers) {
  return (customers || []).filter((c) => Array.isArray(c.pastPurchases) && c.pastPurchases.includes(strain));
}

function firstName(name) {
  return String(name || 'There').trim().split(/\s+/)[0] || 'There';
}

function advise({ inventory = [], customers = [] } = {}) {
  const stock = inventory.filter(cleared);
  const ranked = stock.map((lot) => {
    const buyers = buyersOf(lot.strain, customers);
    return { lot, buyers, onSpecial: String(lot.notes || '').toLowerCase().includes('special') };
  }).sort((a, b) => b.buyers.length - a.buyers.length || (a.lot.quantity || 0) - (b.lot.quantity || 0));

  const waiting = ranked.find((row) => row.buyers.length && !row.onSpecial);
  const top = ranked.find((row) => row.buyers.length);
  const low = stock.filter((lot) => Number(lot.quantity) < 200);

  return {
    native: true,
    provider: 'built-in',
    dealSuggestions: ranked
      .filter((row) => row.onSpecial)
      .map((row) => `${row.lot.strain} is on special. ${row.buyers.length} people already bought it.`),
    inventoryAlerts: low.map((lot) => `${lot.strain} is down to ${lot.quantity}g.`),
    loyaltyOpportunity: top
      ? `${top.buyers.length} people already bought ${top.lot.strain}.`
      : 'No past purchases match a cleared lot yet.',
    next: waiting
      ? {
          strain: waiting.lot.strain,
          buyers: waiting.buyers.length,
          reason: `${waiting.buyers.length} people already bought ${waiting.lot.strain}, and it is not a special yet.`,
        }
      : null,
  };
}

function noteFor(customer, inventory = []) {
  if (!customer) return null;
  const past = Array.isArray(customer.pastPurchases) ? customer.pastPurchases : [];
  const hit = inventory.find((lot) => cleared(lot) && past.includes(lot.strain) && String(lot.notes || '').toLowerCase().includes('special'));
  if (!hit) return null;
  return `${firstName(customer.name)}, ${hit.strain} is on special today. You bought it before.`;
}

function staffReport(offers = []) {
  const byStaff = new Map();
  for (const row of offers) {
    const current = byStaff.get(row.staff) || { staff: row.staff, offered: 0, taken: 0 };
    if (row.action === 'taken') current.taken += 1;
    else current.offered += 1;
    byStaff.set(row.staff, current);
  }
  return [...byStaff.values()];
}

module.exports = { advise, noteFor, staffReport };
