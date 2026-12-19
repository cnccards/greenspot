require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const port = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let orders = [
  { id: 1, spotNumber: 1, status: 'fulfilled', arrived: true, customer: 'Alex', items: ['Blue Dream'], createdAt: new Date().toISOString() }
];
let lots = [
  { id: 1, strain: 'Blue Dream', quantity: 420, price: 12.00, notes: 'Limited drop — special', image: 'https://images.unsplash.com/photo-1603909223429-69bb7101f420?w=400' },
  { id: 2, strain: 'OG Kush', quantity: 310, price: 14.50, notes: 'Fresh harvest', image: 'https://images.unsplash.com/photo-1536819114556-1e10f967fb61?w=400' },
  { id: 3, strain: 'Gelato', quantity: 180, price: 16.00, notes: 'Premium smalls — special', image: 'https://images.unsplash.com/photo-1603909223429-69bb7101f420?w=400' }
];
let nextSpot = 2;
let nextOrderId = 2;
let nextLotId = 4;
let campaigns = [];

const customerHistory = {
  'Alex': ['Blue Dream', 'Gelato'],
  'Sam': ['OG Kush'],
  'Jordan': ['Blue Dream', 'OG Kush'],
  'Taylor': ['Gelato']
};

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

app.post('/api/orders', (req, res) => {
  const spotNumber = nextSpot++;
  const order = { id: nextOrderId++, spotNumber, status: 'pending', arrived: false, customer: req.body.customer || 'Guest', items: req.body.items || [], createdAt: new Date().toISOString() };
  orders.push(order);
  res.json({ spotNumber, orderId: order.id });
});

app.post('/api/orders/arrive', (req, res) => {
  const order = orders.find(o => o.spotNumber == req.body.spotNumber);
  if (order) { order.arrived = true; order.status = 'arrived'; }
  res.json({ success: !!order });
});

app.get('/api/orders', (req, res) => res.json(orders));
app.post('/api/orders/:id/fulfill', (req, res) => {
  const order = orders.find(o => o.id == req.params.id);
  if (order) order.status = 'fulfilled';
  res.json(order || {});
});

app.get('/api/grower/lots', (req, res) => res.json(lots));
app.post('/api/grower/lots', (req, res) => {
  const lot = { id: nextLotId++, ...req.body };
  lots.push(lot);
  res.json(lot);
});

app.get('/api/loyalty/:customer', (req, res) => {
  const past = customerHistory[req.params.customer] || [];
  const onSale = lots.filter(l => past.includes(l.strain) && (l.notes || '').toLowerCase().includes('special'));
  const recommendations = lots.filter(l => !past.includes(l.strain)).slice(0, 2);
  res.json({ past, onSaleNow: onSale, recommendations });
});

app.get('/api/segments', (req, res) => {
  const segments = Object.keys(customerHistory).map(name => ({
    name,
    past: customerHistory[name],
    onSaleCount: lots.filter(l => customerHistory[name].includes(l.strain) && (l.notes || '').toLowerCase().includes('special')).length
  }));
  res.json(segments);
});

app.post('/api/campaigns', (req, res) => {
  const campaign = { id: campaigns.length + 1, ...req.body, sentAt: new Date().toISOString(), estimatedLift: '12-18% repeat orders' };
  campaigns.push(campaign);
  res.json(campaign);
});

app.get('/api/campaigns', (req, res) => res.json(campaigns));

app.get('/api/marketing/insights', (req, res) => {
  res.json({
    message: 'Customers who bought Blue Dream return 3x more often when it is on special.',
    topOpportunity: 'Send Gelato special to Alex, Jordan, and Taylor — all bought related strains recently.',
    estimatedMonthlyLift: '+$4,200 from targeted specials'
  });
});

app.listen(port, () => console.log('Green Spot running on ' + port));
