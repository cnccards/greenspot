require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const port = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// In-memory store with demo data so the site looks alive immediately
let orders = [
  { id: 1, spotNumber: 1, status: 'arrived', arrived: true, createdAt: new Date().toISOString(), items: ['Blue Dream 3.5g'] },
  { id: 2, spotNumber: 2, status: 'pending', arrived: false, createdAt: new Date().toISOString(), items: ['OG Kush 7g'] }
];
let lots = [
  { id: 1, strain: 'Blue Dream', quantity: 500, price: 12.00, notes: 'Limited drop — special', createdAt: new Date().toISOString() },
  { id: 2, strain: 'OG Kush', quantity: 300, price: 14.50, notes: 'Fresh harvest', createdAt: new Date().toISOString() },
  { id: 3, strain: 'Gelato', quantity: 200, price: 16.00, notes: 'Premium smalls', createdAt: new Date().toISOString() }
];
let nextSpot = 3;
let nextOrderId = 3;
let nextLotId = 4;

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', product: 'Green Spot' });
});

app.post('/api/orders', (req, res) => {
  const spotNumber = nextSpot++;
  const order = {
    id: nextOrderId++,
    spotNumber,
    status: 'pending',
    arrived: false,
    createdAt: new Date().toISOString(),
    items: req.body.items || ['Pickup order']
  };
  orders.push(order);
  res.json({ spotNumber, orderId: order.id, message: 'Order placed' });
});

app.post('/api/orders/arrive', (req, res) => {
  const { spotNumber } = req.body;
  const order = orders.find(o => o.spotNumber == spotNumber);
  if (!order) return res.status(404).json({ error: 'Spot not found' });
  order.arrived = true;
  order.status = 'arrived';
  res.json({ success: true, spotNumber, message: 'Staff notified' });
});

app.get('/api/orders', (req, res) => {
  res.json(orders);
});

app.get('/api/orders/spot/:spotNumber', (req, res) => {
  const order = orders.find(o => o.spotNumber == req.params.spotNumber);
  if (!order) return res.status(404).json({ error: 'Not found' });
  res.json(order);
});

app.post('/api/orders/:id/fulfill', (req, res) => {
  const order = orders.find(o => o.id == req.params.id);
  if (!order) return res.status(404).json({ error: 'Not found' });
  order.status = 'fulfilled';
  res.json(order);
});

app.get('/api/grower/lots', (req, res) => {
  res.json(lots);
});

app.post('/api/grower/lots', (req, res) => {
  const lot = {
    id: nextLotId++,
    ...req.body,
    createdAt: new Date().toISOString()
  };
  lots.push(lot);
  res.json(lot);
});

app.listen(port, () => {
  console.log(`Green Spot server running on port ${port}`);
});
