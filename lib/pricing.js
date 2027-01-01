// One list price. Every tool in the product is included. Payments and hardware are not.
// First store is the list rate. Each store after that is less, so a second location is not a second full bill.
const FIRST = 299;
const NEXT = 249;
const ANNUAL_OFF = 0.1;

const INCLUDED = [
  'Register, pickup, and the rules for that store’s state',
  'Unlimited staff logins',
  'Stock, reports, loyalty, and the shadow trail',
  'Adding more stores from one list',
];

const NOT_INCLUDED = [
  'Card or cashless processing. The store keeps its own processor.',
  'Scanners, terminals, and other hardware',
  'A lawyer’s review of the store’s own terms',
];

function quote(storeCount, { annual = false } = {}) {
  const n = Number(storeCount);
  if (!Number.isInteger(n) || n < 1 || n > 200) return { error: 'Enter a whole number of stores from 1 to 200' };
  const monthly = FIRST + (n - 1) * NEXT;
  const yearFull = monthly * 12;
  const year = annual ? Math.round(yearFull * (1 - ANNUAL_OFF)) : yearFull;
  return {
    stores: n,
    monthly,
    year,
    annual: !!annual,
    perStore: Math.round(monthly / n),
    first: FIRST,
    next: NEXT,
    annualOff: ANNUAL_OFF,
  };
}

module.exports = { FIRST, NEXT, ANNUAL_OFF, INCLUDED, NOT_INCLUDED, quote };
