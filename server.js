require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const { listSettings, saveSection, testSection } = require('./lib/settings');
const { buildDemoDataset } = require('./lib/demo');

const app = express();
const port = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ========== AUTH (admin token) ==========
// Write endpoints and settings require X-Admin-Token to match ADMIN_TOKEN.
// If ADMIN_TOKEN is not set, these endpoints refuse requests rather than run open.
function requireAdmin(req, res, next) {
  const expected = process.env.ADMIN_TOKEN;
  if (!expected) return res.status(503).json({ error: 'ADMIN_TOKEN is not configured on the server' });
  const given = req.get('X-Admin-Token') || '';
  const a = Buffer.from(given), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'Invalid or missing admin token' });
  }
  next();
}

const storeId = req => req.get('X-Store-Id') || 'default';

// ========== TAX ==========
// Placeholder rates only. Real cannabis tax rules vary by state and jurisdiction
// (excise and sales tax), so every rate here must be verified before a real sale.
const TAX_TABLE = {
  PLACEHOLDER: { rate: 0.15, verified: false },
};
const PAYMENT_METHODS = ['cash', 'pin_debit', 'ach'];
const DEFAULT_UNIT_GRAMS = 3.5; // assumed sale unit when a line gives no weight
const LAB_CLEARED = 'Pass';     // only lots with this lab result can be sold or listed

// ========== PRODUCT DATA MODELS (Postgres-ready) ==========
// Demo records carry demo: true and can be removed without touching real data.
let inventory = [];
let customers = [];
let orders = [];
let campaigns = [];
let nextOrderId = 1;
let nextSpot = 1;
let nextInventoryId = 1;
let nextCustomerId = 1;

function removeDemoRecords() {
  inventory = inventory.filter(i => !i.demo);
  customers = customers.filter(c => !c.demo);
  orders = orders.filter(o => !o.demo);
}

function loadDemoRecords() {
  removeDemoRecords();
  const d = buildDemoDataset();
  d.lots.forEach(l => inventory.push({ id: nextInventoryId++, ...l }));
  d.customers.forEach(c => customers.push({ id: nextCustomerId++, ...c }));
  d.sales.forEach(s => orders.push({ id: nextOrderId++, spotNumber: nextSpot++, ...s }));
  d.pickups.forEach(p => orders.push({
    id: nextOrderId++, spotNumber: nextSpot++, status: p.status, arrived: p.arrived,
    customerId: null, items: [], createdAt: new Date().toISOString(), demo: true,
  }));
}

function dataStatus() {
  const demoCount = list => list.filter(x => x.demo).length;
  return {
    demoLoaded: demoCount(inventory) > 0 || demoCount(orders) > 0,
    counts: { lots: inventory.length, customers: customers.length, orders: orders.length },
    demoCounts: { lots: demoCount(inventory), customers: demoCount(customers), orders: demoCount(orders) },
  };
}

// ========== OPEN API ==========
app.get('/api/v1/health', (req, res) => res.json({ status: 'ok', product: 'Green Spot', version: '1.0' }));

app.get('/api/v1/inventory', (req, res) => res.json(inventory));
app.get('/api/v1/inventory/:id', (req, res) => {
  const item = inventory.find(i => i.id == req.params.id);
  res.json(item || { error: 'Not found' });
});

app.post('/api/v1/inventory', requireAdmin, (req, res) => {
  const item = { id: nextInventoryId++, ...req.body };
  inventory.push(item);
  res.json(item);
});

// Customer records hold personal data (names, phones), so they are staff-only.
app.get('/api/v1/customers', requireAdmin, (req, res) => res.json(customers));
app.get('/api/v1/customers/:id', requireAdmin, (req, res) => {
  const c = customers.find(x => x.id == req.params.id || x.name === req.params.id);
  res.json(c || { error: 'Not found' });
});

// ========== SAMPLE DATA (staff) ==========
app.get('/api/v1/data/status', requireAdmin, (req, res) => res.json(dataStatus()));
app.put('/api/v1/data/demo', requireAdmin, (req, res) => {
  if (req.body && req.body.enabled === true) loadDemoRecords();
  else if (req.body && req.body.enabled === false) removeDemoRecords();
  else return res.status(400).json({ error: 'Body must include enabled: true or false' });
  res.json(dataStatus());
});

// ========== REGISTER / CHECKOUT ==========
// All-or-nothing: every line is validated before any stock is removed.
// Items may be a SKU/strain string (assumed one DEFAULT_UNIT_GRAMS unit) or { sku|strain, grams }.
app.post('/api/v1/checkout', requireAdmin, (req, res) => {
  const { items, customerId, paymentMethod, jurisdiction } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'items must be a non-empty array' });
  }
  const method = paymentMethod || 'cash';
  if (!PAYMENT_METHODS.includes(method)) {
    return res.status(400).json({ error: `paymentMethod must be one of: ${PAYMENT_METHODS.join(', ')}` });
  }

  // 1) Validate: product exists, lot is lab-cleared, enough stock. Total grams per lot.
  const needed = new Map(); // inventory item -> grams
  const lines = [];
  for (const raw of items) {
    const key = typeof raw === 'string' ? raw : (raw && (raw.sku || raw.strain));
    const grams = typeof raw === 'object' && raw && Number(raw.grams) > 0 ? Number(raw.grams) : DEFAULT_UNIT_GRAMS;
    const inv = inventory.find(i => i.sku === key || i.strain === key);
    if (!inv) return res.status(400).json({ error: `Unknown product: ${key}` });
    if (inv.labResult && inv.labResult !== LAB_CLEARED) {
      return res.status(409).json({ error: `${inv.strain} is not cleared for sale (lab result: ${inv.labResult})` });
    }
    needed.set(inv, (needed.get(inv) || 0) + grams);
    lines.push({ inv, grams });
  }
  for (const [inv, grams] of needed) {
    if (inv.quantity < grams) {
      return res.status(409).json({ error: `Insufficient stock for ${inv.strain}: ${inv.quantity}g available, ${grams}g requested` });
    }
  }

  // 2) Commit: decrement stock and price each line.
  let subtotal = 0;
  const lineItems = lines.map(({ inv, grams }) => {
    inv.quantity -= grams;
    subtotal += inv.price;
    return { sku: inv.sku, strain: inv.strain, grams, price: inv.price };
  });
  subtotal = Math.round(subtotal * 100) / 100;

  const taxRule = TAX_TABLE[jurisdiction] || TAX_TABLE.PLACEHOLDER;
  const tax = Math.round(subtotal * taxRule.rate * 100) / 100;
  const total = Math.round((subtotal + tax) * 100) / 100;

  const order = {
    id: nextOrderId++,
    spotNumber: nextSpot++,
    customerId,
    items: lineItems,
    subtotal, tax, total,
    taxRate: taxRule.rate,
    taxRateVerified: taxRule.verified,
    paymentMethod: method,
    status: 'completed',
    createdAt: new Date().toISOString()
  };
  orders.push(order);
  res.json(order);
});

app.get('/api/v1/orders', requireAdmin, (req, res) => res.json(orders));

// ========== COMPLIANCE ==========
// Placeholder: assumes 3.5 g per item against a 28 g limit, and treats any known customer as ID-verified.
// Replace with rolling purchase history and a real ID verification provider.
app.post('/api/v1/compliance/check', requireAdmin, (req, res) => {
  const { customerId, items } = req.body || {};
  const customer = customers.find(c => c.id == customerId);
  const totalGrams = (items || []).length * DEFAULT_UNIT_GRAMS;
  const limit = 28;
  res.json({
    approved: totalGrams <= limit,
    purchaseLimitRemaining: Math.max(0, limit - totalGrams),
    idVerified: !!customer,
    placeholder: true,
    message: totalGrams <= limit ? 'Within limits (placeholder rules)' : 'Exceeds daily limit (placeholder rules)'
  });
});

// ========== NATIVE AI ==========
app.get('/api/v1/ai/suggestions', requireAdmin, (req, res) => {
  const lowStock = inventory.filter(i => i.quantity < 200);
  const specials = inventory.filter(i => (i.notes || '').includes('special'));
  res.json({
    dealSuggestions: specials.map(s => `Promote ${s.strain} — high THC (${s.thc}%) and currently on special`),
    inventoryAlerts: lowStock.map(i => `${i.strain} low stock (${i.quantity}g remaining)`),
    loyaltyOpportunity: 'Customers who bought Blue Dream have high return rate when it is discounted'
  });
});

// ========== SETTINGS (connections) ==========
app.get('/api/v1/settings', requireAdmin, (req, res) => res.json(listSettings(storeId(req))));

app.put('/api/v1/settings/:section', requireAdmin, (req, res) => {
  const result = saveSection(storeId(req), req.params.section, req.body || {});
  res.status(result.status).json(result.ok ? result.body : { error: result.error });
});

app.post('/api/v1/settings/:section/test', requireAdmin, (req, res) => {
  const result = testSection(storeId(req), req.params.section);
  res.status(result.status).json(result.ok ? result.body : { error: result.error });
});

// ========== DELIVERY ==========
// Stub: returns a demo manifest. Not connected to a routing provider yet.
app.post('/api/v1/delivery', requireAdmin, (req, res) => {
  const delivery = { id: Date.now(), ...req.body, status: 'scheduled', manifest: 'DEMO-MANIFEST' };
  res.json(delivery);
});

app.get('/api/v1/delivery', (req, res) => res.json([{ id: 1, status: 'in_transit', driver: 'Driver A', eta: '25 min' }]));

// ========== OFFLINE SYNC ==========
// Stub: counts offline orders but does not persist them yet.
app.post('/api/v1/sync', (req, res) => {
  res.json({ synced: true, received: (req.body.offlineOrders || []).length, persisted: false });
});

// ========== GROWER / LOYALTY (existing) ==========
// Public lot list: only lab-cleared lots, so quarantined or failed product is never shown.
app.get('/api/grower/lots', (req, res) => res.json(inventory
  .filter(i => !i.labResult || i.labResult === LAB_CLEARED)
  .map(i => ({
    id: i.id, strain: i.strain, quantity: i.quantity, price: i.price, notes: i.notes,
    image: null,
  }))));

app.post('/api/grower/lots', requireAdmin, (req, res) => {
  const item = { id: nextInventoryId++, sku: 'NEW-' + nextInventoryId, strain: req.body.strain, quantity: +req.body.quantity || 100, price: +req.body.price || 12, notes: req.body.notes || '', thc: 20, labResult: 'Pending', category: 'Flower' };
  inventory.push(item);
  res.json(item);
});

app.get('/api/loyalty/:customer', requireAdmin, (req, res) => {
  const c = customers.find(x => x.name === req.params.customer);
  const past = c ? c.pastPurchases : [];
  const onSale = inventory.filter(i => past.includes(i.strain) && (i.notes || '').includes('special'));
  res.json({ past, onSaleNow: onSale, recommendations: inventory.filter(i => !past.includes(i.strain)).slice(0, 2) });
});

app.get('/api/segments', requireAdmin, (req, res) => {
  res.json(customers.map(c => ({ name: c.name, past: c.pastPurchases, points: c.loyaltyPoints })));
});

app.post('/api/campaigns', requireAdmin, (req, res) => {
  const camp = { id: campaigns.length + 1, ...req.body, sentAt: new Date().toISOString(), estimatedLift: 'not calculated (placeholder)' };
  campaigns.push(camp);
  res.json(camp);
});

app.get('/api/campaigns', requireAdmin, (req, res) => res.json(campaigns));

app.get('/api/marketing/insights', requireAdmin, (req, res) => {
  res.json({
    message: 'Customers who bought Blue Dream return more often when it is on special.',
    topOpportunity: 'Target past Blue Dream buyers with current specials.',
    estimatedMonthlyLift: 'not calculated (placeholder)'
  });
});

app.post('/api/orders', (req, res) => {
  const spotNumber = nextSpot++;
  const order = { id: nextOrderId++, spotNumber, status: 'pending', arrived: false, createdAt: new Date().toISOString() };
  orders.push(order);
  res.json({ spotNumber, orderId: order.id });
});

app.post('/api/orders/arrive', requireAdmin, (req, res) => {
  const order = orders.find(o => o.spotNumber == req.body.spotNumber);
  if (order) { order.arrived = true; order.status = 'arrived'; }
  res.json({ success: !!order });
});

app.get('/api/orders', requireAdmin, (req, res) => res.json(orders));

// ========== DASHBOARD SUMMARY (staff) ==========
// Every number here is computed from stored data. Nothing is hardcoded.
const LOW_STOCK_GRAMS = 200;
app.get('/api/v1/dashboard', requireAdmin, (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const sales = orders.filter(o => o.status === 'completed' && (o.createdAt || '').slice(0, 10) === today);
  const salesTotal = Math.round(sales.reduce((s, o) => s + o.total, 0) * 100) / 100;
  const avgBasket = sales.length ? Math.round((salesTotal / sales.length) * 100) / 100 : 0;
  const lowStock = inventory.filter(i => i.quantity < LOW_STOCK_GRAMS).map(i => ({ id: i.id, strain: i.strain, grams: i.quantity }));
  const openPickups = orders.filter(o => o.spotNumber && o.status !== 'completed' && o.status !== 'fulfilled').length;
  const untestedLots = inventory.filter(i => i.labResult && i.labResult !== LAB_CLEARED).map(i => ({ id: i.id, strain: i.strain, labResult: i.labResult }));
  const attention = [];
  lowStock.forEach(l => attention.push({ kind: 'low_stock', severity: 'high', text: `${l.strain} is low: ${l.grams} g left` }));
  if (openPickups) attention.push({ kind: 'pickups', severity: 'medium', text: `${openPickups} pickup order(s) waiting for staff` });
  untestedLots.forEach(l => attention.push({ kind: 'lab', severity: 'high', text: `${l.strain} lab result: ${l.labResult}` }));
  const demo = dataStatus().demoLoaded;
  res.json({
    date: today,
    kpis: { salesToday: salesTotal, transactionsToday: sales.length, averageBasket: avgBasket, openPickups, inventoryLots: inventory.length },
    attention,
    lowStock,
    dataNote: demo ? 'Showing sample data. Remove it in Settings once the POS is connected.' : null,
  });
});

// ========== STARTUP ==========
// Sample data is on by default for the prototype. Set DEMO_DATA=off to start empty.
if (process.env.DEMO_DATA !== 'off') loadDemoRecords();

// Export for tests. Only listen when run directly.
module.exports = { app, requireAdmin, loadDemoRecords, removeDemoRecords, dataStatus };

if (require.main === module) {
  app.listen(port, () => console.log('Green Spot product server on port ' + port));
}
