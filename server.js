require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const port = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// In-memory store for demo (replace with Postgres later)
let orders = [];
let lots = [];
let nextSpot = 1;

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', product: 'Green Spot' });
});

// Place order and assign spot number
app.post('/api/orders', (req, res) => {
  const spotNumber = nextSpot++;
  const order = {
    id: orders.length + 1,
    spotNumber,
    status: 'pending',
    arrived: false,
    createdAt: new Date().toISOString(),
    items: req.body.items || ['Sample order']
  };
  orders.push(order);
  res.json({ spotNumber, orderId: order.id, message: 'Order placed' });
});

// Customer arrival check-in
app.post('/api/orders/arrive', (req, res) => {
  const { spotNumber } = req.body;
  const order = orders.find(o => o.spotNumber == spotNumber);
  if (!order) return res.status(404).json({ error: 'Spot not found' });
  order.arrived = true;
  order.status = 'arrived';
  res.json({ success: true, spotNumber, message: 'Staff notified' });
});

// Get all orders (staff queue)
app.get('/api/orders', (req, res) => {
  res.json(orders);
});

// Lookup by spot
app.get('/api/orders/spot/:spotNumber', (req, res) => {
  const order = orders.find(o => o.spotNumber == req.params.spotNumber);
  if (!order) return res.status(404).json({ error: 'Not found' });
  res.json(order);
});

// Mark order fulfilled
app.post('/api/orders/:id/fulfill', (req, res) => {
  const order = orders.find(o => o.id == req.params.id);
  if (!order) return res.status(404).json({ error: 'Not found' });
  order.status = 'fulfilled';
  res.json(order);
});

// Grower lots
app.get('/api/grower/lots', (req, res) => {
  res.json(lots);
});

app.post('/api/grower/lots', (req, res) => {
  const lot = {
    id: lots.length + 1,
    ...req.body,
    createdAt: new Date().toISOString()
  };
  lots.push(lot);
  res.json(lot);
});

app.listen(port, () => {
  console.log(`Green Spot server running on port ${port}`);
});
