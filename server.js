require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const path = require('path');

const app = express();
const port = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Postgres pool (works with Render DATABASE_URL)
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', product: 'Green Spot' });
});

// Placeholder routes
app.get('/api/orders', async (req, res) => {
  res.json({ message: 'Order queue endpoint - coming soon' });
});

app.post('/api/orders', async (req, res) => {
  // TODO: create order and assign spot number
  const spotNumber = Math.floor(Math.random() * 900) + 100;
  res.json({ spotNumber, message: 'Order placed' });
});

app.get('/api/orders/spot/:spotNumber', async (req, res) => {
  res.json({ message: `Lookup for spot ${req.params.spotNumber}` });
});

app.get('/api/grower/lots', async (req, res) => {
  res.json({ message: 'Grower inventory lots' });
});

app.post('/api/grower/lots', async (req, res) => {
  res.json({ message: 'Lot submitted' });
});

app.listen(port, () => {
  console.log(`Green Spot server running on port ${port}`);
});
