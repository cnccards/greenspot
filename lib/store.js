// Saves Green Spot's product data to Postgres.
// The server keeps working data in memory and writes a full snapshot to one row after each
// successful change. Set DATABASE_URL to turn saving on. Without it, data stays in memory only.
const { Pool } = require('pg');

const TABLE = 'greenspot_state';

function createStore(connectionString) {
  // Give up after 20 seconds instead of waiting forever, so a stuck database shows an error in the logs.
  const pool = new Pool({ connectionString, max: 4, connectionTimeoutMillis: 20000 });
  return {
    async init() {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS ${TABLE} (
          id integer PRIMARY KEY,
          data jsonb NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now()
        )`);
    },
    // Returns the saved snapshot object, or null if nothing has been saved yet.
    async load() {
      const r = await pool.query(`SELECT data FROM ${TABLE} WHERE id = 1`);
      return r.rows[0] ? r.rows[0].data : null;
    },
    // Takes a JSON string so the snapshot is fixed at the moment of the change.
    async save(json) {
      await pool.query(
        `INSERT INTO ${TABLE} (id, data, updated_at) VALUES (1, $1::jsonb, now())
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
        [json]
      );
    },
    close() { return pool.end(); },
  };
}

module.exports = { createStore };
