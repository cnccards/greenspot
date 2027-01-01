-- Green Spot initial schema (run against Render Postgres)

CREATE TABLE IF NOT EXISTS growers (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  contact_email TEXT,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lots (
  id SERIAL PRIMARY KEY,
  grower_id INTEGER REFERENCES growers(id),
  strain TEXT NOT NULL,
  batch_id TEXT,
  quantity_grams NUMERIC,
  suggested_price NUMERIC,
  notes TEXT,
  available BOOLEAN DEFAULT true,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  strain TEXT,
  category TEXT,
  price NUMERIC,
  inventory_grams NUMERIC DEFAULT 0
);

CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  spot_number INTEGER UNIQUE,
  customer_name TEXT,
  status TEXT DEFAULT 'pending', -- pending, ready, fulfilled
  total NUMERIC,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER REFERENCES orders(id),
  product_id INTEGER REFERENCES products(id),
  quantity NUMERIC
);

CREATE TABLE IF NOT EXISTS deals (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  lot_id INTEGER REFERENCES lots(id),
  discount_percent NUMERIC,
  active BOOLEAN DEFAULT true
);

-- Future improvements: move from JSON blob to relational tables.
-- Example additional tables needed:
-- CREATE TABLE IF NOT EXISTS staff (
--   id SERIAL PRIMARY KEY,
--   email TEXT UNIQUE NOT NULL,
--   password_hash TEXT NOT NULL,
--   role TEXT,
--   store_ids INTEGER[],
--   created_at TIMESTAMP DEFAULT NOW()
-- );
-- Add indexes once relational: CREATE INDEX idx_orders_status ON orders(status);
