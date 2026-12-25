// Sample data for demos and the staff preview. Every record is flagged demo: true so it can
// be removed without touching real data. Built from a fixed seed so the same demo looks the
// same every time, while still being relative to "now" so today's sales appear on the dashboard.

const DEMO_LOTS = [
  { sku: 'BD-001', strain: 'Blue Dream', category: 'Flower', menuCategory: 'Flower', batchId: 'BATCH-BD-042', quantity: 420, price: 12.00, thc: 22.5, cbd: 0.4, terpenes: 'Myrcene, Pinene', labResult: 'Pass', location: 'Vault A', notes: 'special' },
  { sku: 'OG-002', strain: 'OG Kush', category: 'Flower', menuCategory: 'Flower', batchId: 'BATCH-OG-031', quantity: 310, price: 14.50, thc: 24.1, cbd: 0.2, terpenes: 'Limonene, Caryophyllene', labResult: 'Pass', location: 'Vault A', notes: '' },
  { sku: 'GE-003', strain: 'Gelato', category: 'Flower', menuCategory: 'Flower', batchId: 'BATCH-GE-018', quantity: 180, price: 16.00, thc: 26.0, cbd: 0.1, terpenes: 'Caryophyllene, Linalool', labResult: 'Pass', location: 'Vault B', notes: 'special' },
  { sku: 'WC-004', strain: 'Wedding Cake', category: 'Flower', menuCategory: 'Flower', batchId: 'BATCH-WC-007', quantity: 95, price: 15.00, thc: 25.2, cbd: 0.3, terpenes: 'Limonene, Pinene', labResult: 'Pass', location: 'Vault B', notes: '' },
  { sku: 'SD-005', strain: 'Sour Diesel', category: 'Flower', menuCategory: 'Flower', batchId: 'BATCH-SD-022', quantity: 260, price: 13.50, thc: 23.0, cbd: 0.2, terpenes: 'Terpinolene, Myrcene', labResult: 'Pass', location: 'Vault A', notes: '' },
  { sku: 'PE-006', strain: 'Pineapple Express', category: 'Flower', menuCategory: 'Flower', batchId: 'BATCH-PE-011', quantity: 40, price: 14.00, thc: 19.8, cbd: 0.5, terpenes: 'Myrcene, Limonene', labResult: 'Pending', location: 'Quarantine', notes: '' },
  { sku: 'GP-007', strain: 'Granddaddy Purple', category: 'Flower', menuCategory: 'Flower', batchId: 'BATCH-GP-016', quantity: 520, price: 11.50, thc: 20.1, cbd: 0.6, terpenes: 'Myrcene, Linalool', labResult: 'Pass', location: 'Vault A', notes: 'special' },
  { sku: 'LC-008', strain: 'Lemon Cherry Gelato', category: 'Flower', menuCategory: 'Flower', batchId: 'BATCH-LC-004', quantity: 150, price: 17.00, thc: 27.4, cbd: 0.1, terpenes: 'Limonene, Caryophyllene', labResult: 'Fail', location: 'Quarantine', notes: '' },
  { sku: 'GUM-101', strain: 'Watermelon Gummies', category: 'Edibles', menuCategory: 'Edibles', batchId: 'BATCH-GM-009', quantity: 500, price: 18.00, thc: null, mgPerPiece: 10, piecesPerPackage: 10, unit: 'each', cbd: 0, terpenes: '', labResult: 'Pass', location: 'Vault B', notes: '10 pieces per package' },
  { sku: 'GUM-102', strain: 'Sour Gummy Mix', category: 'Edibles', menuCategory: 'Edibles', batchId: 'BATCH-GM-010', quantity: 500, price: 20.00, thc: null, mgPerPiece: 5, piecesPerPackage: 10, unit: 'each', cbd: 0, terpenes: '', labResult: 'Pass', location: 'Vault B', notes: '10 pieces per package' }
];

const DEMO_CUSTOMERS = [
  { name: 'Alex', phone: '555-0101', pastPurchases: ['Blue Dream', 'Gelato'], loyaltyPoints: 240, lastVisit: 2, sample: 'Regular, buys on special' },
  { name: 'Sam', phone: '555-0102', pastPurchases: ['OG Kush'], loyaltyPoints: 85, lastVisit: 9, sample: 'Occasional' },
  { name: 'Jordan', phone: '555-0103', pastPurchases: ['Blue Dream', 'OG Kush'], loyaltyPoints: 160, lastVisit: 4, sample: 'Two-strain buyer' },
  { name: 'Taylor', phone: '555-0104', pastPurchases: ['Gelato'], loyaltyPoints: 60, lastVisit: 14, sample: 'Lapsed, win-back target' },
  { name: 'Morgan', phone: '555-0105', pastPurchases: ['Granddaddy Purple', 'Sour Diesel'], loyaltyPoints: 310, lastVisit: 1, sample: 'VIP candidate' },
  { name: 'Riley', phone: '555-0106', pastPurchases: ['Wedding Cake'], loyaltyPoints: 25, lastVisit: 0, sample: 'New this month' },
  // Deliberate duplicate of Alex, entered again at the counter with a different name and phone format.
  { name: 'Alex R.', phone: '(555) 010-1', pastPurchases: ['Gelato'], loyaltyPoints: 30, lastVisit: 6, sample: 'Duplicate to merge' },
];

// Sample discount rules. Dates are set relative to today when the dataset is built.
function sampleDiscounts(now) {
  const day = offset => new Date(now.getTime() + offset * 86400000).toISOString().slice(0, 10);
  return [
    { name: 'Gelato weekend deal', kind: 'percent', value: 15, appliesTo: { type: 'strain', values: ['Gelato'] },
      priority: 10, active: true, startDate: day(-7), endDate: day(30) },
    { name: 'Blue Dream special', kind: 'percent', value: 10, appliesTo: { type: 'strain', values: ['Blue Dream'] },
      priority: 5, active: true, startDate: day(-14), endDate: day(14) },
    { name: 'Grower clearance (old)', kind: 'fixed', value: 2, appliesTo: { type: 'all', values: [] },
      priority: 1, active: false, startDate: day(-60), endDate: day(-30) },
  ];
}

// Minutes before "now" for today's sales, and days before today for earlier sales.
const TODAY_SALES_MINUTES_AGO = [4, 11, 17, 26, 34, 49, 63, 80, 104, 131, 158, 190, 230, 270];
const EARLIER_SALES_DAYS_AGO = [1, 1, 2, 3, 3, 4, 5, 6, 6];

// Deterministic picker so the same demo is produced every time.
function picker(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PAYMENTS = ['cash', 'pin_debit', 'ach'];

// Returns plain records without ids. The server assigns ids when it loads them.
// `sellable` lots are the ones the sample sales draw from, so every sale matches stock that was on hand.
function buildDemoDataset(now = new Date()) {
  const rand = picker(20261219);
  const sellable = DEMO_LOTS.filter(l => l.labResult === 'Pass');
  const pickItem = () => sellable[Math.floor(rand() * sellable.length)];

  const saleFor = (when, i) => {
    const lines = [pickItem()];
    if (i % 3 === 0) lines.push(pickItem());
    const items = lines.map(l => ({ sku: l.sku, strain: l.strain, grams: 3.5, price: l.price }));
    const subtotal = Math.round(items.reduce((s, x) => s + x.price, 0) * 100) / 100;
    const tax = Math.round(subtotal * 0.166 * 100) / 100;
    return {
      items, subtotal, tax, total: Math.round((subtotal + tax) * 100) / 100,
      paymentMethod: PAYMENTS[i % PAYMENTS.length], status: 'completed', taxRate: 0.166, taxRateVerified: true,
      createdAt: when.toISOString(), demo: true,
    };
  };

  const todayStart = new Date(now); todayStart.setHours(0, 0, 0, 0);
  const sales = [];
  TODAY_SALES_MINUTES_AGO.forEach((m, i) => {
    let when = new Date(now.getTime() - m * 60000);
    if (when < todayStart) when = new Date(todayStart.getTime() + 60000); // keep today's sales on today
    sales.push(saleFor(when, i));
  });
  EARLIER_SALES_DAYS_AGO.forEach((d, i) => {
    const when = new Date(now.getTime() - d * 86400000 - (i * 37 + 90) * 60000);
    sales.push(saleFor(when, i + 1));
  });

  // Waiting pickups with real items and spots, so the queue reads like a busy afternoon. Spot 4 is left free for the walkthrough.
  const lineFor = l => ({ sku: l.sku, strain: l.strain, grams: 3.5, price: l.price });
  const onWayAt = new Date(now.getTime() - 6 * 60000).toISOString();
  const pickups = [
    { status: 'pending', arrived: false, parkingSpot: '7', items: [lineFor(sellable[0]), lineFor(sellable[1])], onWayAt, demo: true },
    { status: 'pending', arrived: false, parkingSpot: '8', items: [lineFor(sellable[2])], demo: true },
    { status: 'arrived', arrived: true, parkingSpot: '9', items: [lineFor(sellable[3])], demo: true },
  ];

  return {
    discounts: sampleDiscounts(now).map(d => ({ ...d, demo: true })),
    lots: DEMO_LOTS.map(l => ({ ...l, demo: true })),
    customers: DEMO_CUSTOMERS.map(({ sample, lastVisit, ...c }) => ({
      ...c, demo: true, sample,
      lastVisit: new Date(now.getTime() - lastVisit * 86400000).toISOString().slice(0, 10),
    })),
    sales,
    pickups,
  };
}

module.exports = { buildDemoDataset, DEMO_LOTS };
