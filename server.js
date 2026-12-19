require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const port = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Demo data with customer history for loyalty
let orders = [
  { id: 1, spotNumber: 1, status: 'fulfilled', arrived: true, customer: 'Alex', items: ['Blue Dream'], createdAt: new Date().toISOString() },
  { id: 2, spotNumber: 2, status: 'arrived', arrived: true, customer: 'Sam', items: ['OG Kush'], createdAt: new Date().toISOString() }
];
let lots = [
  { id: 1, strain: 'Blue Dream', quantity: 420, price: 12.00, notes: 'Limited drop — special', image: 'https://images.unsplash.com/photo-1603909223429-69bb7101f420?w=400', createdAt: new Date().toISOString() },
  { id: 2, strain: 'OG Kush', quantity: 310, price: 14.50, notes: 'Fresh harvest', image: 'https://images.unsplash.com/photo-1536819114556-1e10f967fb61?w=400', createdAt: new Date().toISOString() },
  { id: 3, strain: 'Gelato', quantity: 180, price: 16.00, notes: 'Premium smalls', image: 'https://images.unsplash.com/photo-1603909223429-69bb7101f420?w=400', createdAt: new Date().toISOString() }
];
let nextSpot = 3;
let nextOrderId = 3;
let nextLotId = 4;

// Simulated past purchases for loyalty marketing
const customerHistory = {
  'Alex': ['Blue Dream', 'Gelato'],
  'Sam': ['OG Kush'],
  'Jordan': ['Blue Dream', 'OG Kush']
};

app.get('/api/health', (req, res) => res.json({ status: 'ok', product: 'Green Spot' }));

app.post('/api/orders', (req, res) => {
  const spotNumber = nextSpot++;
  const order = {
    id: nextOrderId++,
    spotNumber,
    status: 'pending',
    arrived: false,
    customer: req.body.customer || 'Guest',
    items: req.body.items || ['Pickup order'],
    createdAt: new Date().toISOString()
  };
  orders.push(order);
  res.json({ spotNumber, orderId: order.id });
});

app.post('/api/orders/arrive', (req, res) => {
  const order = orders.find(o => o.spotNumber == req.body.spotNumber);
  if (!order) return res.status(404).json({ error: 'Not found' });
  order.arrived = true;
  order.status = 'arrived';
  res.json({ success: true });
});

app.get('/api/orders', (req, res) => res.json(orders));

app.post('/api/orders/:id/fulfill', (req, res) => {
  const order = orders.find(o => o.id == req.params.id);
  if (!order) return res.status(404).json({ error: 'Not found' });
  order.status = 'fulfilled';
  res.json(order);
});

app.get('/api/grower/lots', (req, res) => res.json(lots));

app.post('/api/grower/lots', (req, res) => {
  const lot = { id: nextLotId++, ...req.body, createdAt: new Date().toISOString() };
  lots.push(lot);
  res.json(lot);
});

// Loyalty / personalized specials
app.get('/api/loyalty/:customer', (req, res) => {
  const past = customerHistory[req.params.customer] || [];
  const onSale = lots.filter(l => past.includes(l.strain) && l.notes && l.notes.toLowerCase().includes('special'));
  const recommendations = lots.filter(l => !past.includes(l.strain)).slice(0, 2);
  res.json({ past, onSaleNow: onSale, recommendations });
});

app.get('/api/marketing/insights', (req, res) => {
  res.json({
    message: 'Customers who bought Blue Dream are 3x more likely to return when it goes on special.',
    topOpportunity: 'Push Gelato special to Alex and Jordan — both bought Blue Dream recently.'
  });
});

app.listen(port, () => console.log(`Green Spot on ${port}`));
