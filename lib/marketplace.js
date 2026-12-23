// Grower-backed specials and the wholesale board. Pure logic; the server holds the records.
// Dates are YYYY-MM-DD in store time. A special shows on a store's menu only after the store accepts it.

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const today = (now = new Date()) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function validSpecial(b, lot) {
  if (!lot) return 'That lot is not in this store';
  const amount = Number(b.amountOff);
  if (!(amount > 0) || amount > Number(lot.price)) return `Amount off must be more than $0 and no more than the lot price ($${Number(lot.price).toFixed(2)})`;
  if (!ISO.test(String(b.startsOn || '')) || !ISO.test(String(b.endsOn || ''))) return 'Dates must be YYYY-MM-DD';
  if (String(b.endsOn) < String(b.startsOn)) return 'The end date must be on or after the start date';
  const title = String(b.title || '').trim();
  if (title.length < 3 || title.length > 60) return 'The special needs a title of 3 to 60 characters';
  return null;
}

// Specials a store shows on its menu: accepted, inside their dates, lot still lab-passed and in stock.
function menuSpecials({ specials = [], storeId, lots = [], growers = [], now = new Date() }) {
  const day = today(now);
  const out = [];
  for (const s of specials) {
    if (s.storeId !== storeId || s.status !== 'accepted') continue;
    if (s.startsOn > day || s.endsOn < day) continue;
    const lot = lots.find(l => l.id === s.lotId && l.storeId === storeId && l.labResult === 'Pass' && l.quantity > 0);
    if (!lot) continue;
    const grower = growers.find(g => g.id === s.growerId);
    const was = Number(lot.price);
    out.push({ id: s.id, lotId: lot.id, title: s.title, strain: lot.strain, was, now: Math.max(0, Math.round((was - Number(s.amountOff)) * 100) / 100), fundedBy: grower ? grower.name : 'Grower', endsOn: s.endsOn });
  }
  return out;
}

// Listings that stores can see: approved growers only.
function visibleListings({ listings = [], growers = [] }) {
  return listings
    .filter(l => l.status === 'active' && l.unitsAvailable > 0)
    .map(l => {
      const g = growers.find(x => x.id === l.growerId);
      return g && g.approved ? { id: l.id, growerName: g.name, strain: l.strain, unitGrams: l.unitGrams, pricePerUnit: l.pricePerUnit, unitsAvailable: l.unitsAvailable, coaUrl: l.coaUrl || null } : null;
    })
    .filter(Boolean);
}

module.exports = { validSpecial, menuSpecials, visibleListings, today };
