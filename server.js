require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const port = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ========== PRODUCT DATA MODELS (Postgres-ready) ==========
let inventory = [
  { id: 1, sku: 'BD-001', strain: 'Blue Dream', category: 'Flower', batchId: 'BATCH-BD-042', quantity: 420, price: 12.00, thc: 22.5, cbd: 0.4, terpenes: 'Myrcene, Pinene', labResult: 'Pass', location: 'Vault A', notes: 'special' },
  { id: 2, sku: 'OG-002', strain: 'OG Kush', category: 'Flower', batchId: 'BATCH-OG-031', quantity: 310, price: 14.50, thc: 24.1, cbd: 0.2, terpenes: 'Limonene, Caryophyllene', labResult: 'Pass', location: 'Vault A', notes: '' },
  { id: 3, sku: 'GE-003', strain: 'Gelato', category: 'Flower', batchId: 'BATCH-GE-018', quantity: 180, price: 16.00, thc: 26.0, cbd: 0.1, terpenes: 'Caryophyllene, Linalool', labResult: 'Pass', location: 'Vault B', notes: 'special' }
];

let customers = [
  { id: 1, name: 'Alex', phone: '555-0101', pastPurchases: ['Blue Dream', 'Gelato'], loyaltyPoints: 240, lastVisit: '2026-12-15' },
  { id: 2, name: 'Sam', phone: '555-0102', pastPurchases: ['OG Kush'], loyaltyPoints: 85, lastVisit: '2026-12-10' },
  { id: 3, name: 'Jordan', phone: '555-0103', pastPurchases: ['Blue Dream', 'OG Kush'], loyaltyPoints: 160, lastVisit: '2026-12-12' }
];

let orders = [];
let nextOrderId = 1;
let nextSpot = 1;
let campaigns = [];
let nextInventoryId = 4;

// ========== OPEN API ==========
app.get('/api/v1/health', (req, res) => res.json({ status: 'ok', product: 'Green Spot', version: '1.0' }));

app.get('/api/v1/inventory', (req, res) => res.json(inventory));
app.get('/api/v1/inventory/:id', (req, res) => {
  const item = inventory.find(i => i.id == req.params.id);
  res.json(item || { error: 'Not found' });
});

app.post('/api/v1/inventory', (req, res) => {
  const item = { id: nextInventoryId++, ...req.body };
  inventory.push(item);
  res.json(item);
});

app.get('/api/v1/customers', (req, res) => res.json(customers));
app.get('/api/v1/customers/:id', (req, res) => {
  const c = customers.find(x => x.id == req.params.id || x.name === req.params.id);
  res.json(c || { error: 'Not found' });
});

// ========== REGISTER / CHECKOUT ==========
app.post('/api/v1/checkout', (req, res) => {
  const { items, customerId, paymentMethod } = req.body;
  let subtotal = 0;
  const lineItems = [];
  (items || []).forEach(sku => {
    const inv = inventory.find(i => i.sku === sku || i.strain === sku);
    if (inv && inv.quantity > 0) {
      subtotal += inv.price;
      inv.quantity -= 1;
      lineItems.push({ sku: inv.sku, strain: inv.strain, price: inv.price });
    }
  });
  const tax = Math.round(subtotal * 0.15 * 100) / 100;
  const total = subtotal + tax;
  const order = {
    id: nextOrderId++,
    spotNumber: nextSpot++,
    customerId,
    items: lineItems,
    subtotal, tax, total,
    paymentMethod: paymentMethod || 'cash',
    status: 'completed',
    createdAt: new Date().toISOString()
  };
  orders.push(order);
  res.json(order);
});

app.get('/api/v1/orders', (req, res) => res.json(orders));

// ========== COMPLIANCE ==========
app.post('/api/v1/compliance/check', (req, res) => {
  const { customerId, items } = req.body;
  const customer = customers.find(c => c.id == customerId);
  const totalGrams = (items || []).length * 3.5;
  const limit = 28;
  res.json({
    approved: totalGrams <= limit,
    purchaseLimitRemaining: Math.max(0, limit - totalGrams),
    idVerified: !!customer,
    message: totalGrams <= limit ? 'Within limits' : 'Exceeds daily limit'
  });
});

// ========== NATIVE AI ==========
app.get('/api/v1/ai/suggestions', (req, res) => {
  const lowStock = inventory.filter(i => i.quantity < 200);
  const specials = inventory.filter(i => (i.notes || '').includes('special'));
  res.json({
    dealSuggestions: specials.map(s => `Promote ${s.strain} — high THC (${s.thc}%) and currently on special`),
    inventoryAlerts: lowStock.map(i => `${i.strain} low stock (${i.quantity}g remaining)`),
    loyaltyOpportunity: 'Customers who bought Blue Dream have high return rate when it is discounted'
  });
});

// ========== DELIVERY ==========
app.post('/api/v1/delivery', (req, res) => {
  const delivery = { id: Date.now(), ...req.body, status: 'scheduled', manifest: 'DEMO-MANIFEST' };
  res.json(delivery);
});

app.get('/api/v1/delivery', (req, res) => res.json([{ id: 1, status: 'in_transit', driver: 'Driver A', eta: '25 min' }]));

// ========== OFFLINE SYNC ==========
app.post('/api/v1/sync', (req, res) => {
  res.json({ synced: true, received: (req.body.offlineOrders || []).length });
});

// ========== GROWER / LOYALTY (existing) ==========
app.get('/api/grower/lots', (req, res) => res.json(inventory.map(i => ({
  id: i.id, strain: i.strain, quantity: i.quantity, price: i.price, notes: i.notes,
  image: 'https://images.unsplash.com/photo-1603909223429-69bb7101f420?w=400'
}))));

app.post('/api/grower/lots', (req, res) => {
  const item = { id: nextInventoryId++, sku: 'NEW-' + nextInventoryId, strain: req.body.strain, quantity: +req.body.quantity || 100, price: +req.body.price || 12, notes: req.body.notes || '', thc: 20, labResult: 'Pending', category: 'Flower' };
  inventory.push(item);
  res.json(item);
});

app.get('/api/loyalty/:customer', (req, res) => {
  const c = customers.find(x => x.name === req.params.customer);
  const past = c ? c.pastPurchases : [];
  const onSale = inventory.filter(i => past.includes(i.strain) && (i.notes || '').includes('special'));
  res.json({ past, onSaleNow: onSale, recommendations: inventory.filter(i => !past.includes(i.strain)).slice(0, 2) });
});

app.get('/api/segments', (req, res) => {
  res.json(customers.map(c => ({ name: c.name, past: c.pastPurchases, points: c.loyaltyPoints })));
});

app.post('/api/campaigns', (req, res) => {
  const camp = { id: campaigns.length + 1, ...req.body, sentAt: new Date().toISOString(), estimatedLift: '12-18%' };
  campaigns.push(camp);
  res.json(camp);
});

app.get('/api/campaigns', (req, res) => res.json(campaigns));

app.get('/api/marketing/insights', (req, res) => {
  res.json({
    message: 'Customers who bought Blue Dream return more often when it is on special.',
    topOpportunity: 'Target past Blue Dream buyers with current specials.',
    estimatedMonthlyLift: '+$4,200'
  });
});

app.post('/api/orders', (req, res) => {
  const spotNumber = nextSpot++;
  const order = { id: nextOrderId++, spotNumber, status: 'pending', arrived: false, createdAt: new Date().toISOString() };
  orders.push(order);
  res.json({ spotNumber, orderId: order.id });
});

app.post('/api/orders/arrive', (req, res) => {
  const order = orders.find(o => o.spotNumber == req.body.spotNumber);
  if (order) { order.arrived = true; order.status = 'arrived'; }
  res.json({ success: !!order });
});

app.get('/api/orders', (req, res) => res.json(orders));

app.listen(port, () => console.log('Green Spot product server on port ' + port));
