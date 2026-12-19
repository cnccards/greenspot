// Saves a copy of this deployment's data to backups/ and checks that the copy is complete.
// Usage: DATABASE_URL=... node scripts/backup.js
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { createStore } = require('../lib/store');
const { checkBackup } = require('../lib/backup');

(async () => {
  if (!process.env.DATABASE_URL) { console.error('Set DATABASE_URL first.'); process.exit(1); }
  const db = createStore(process.env.DATABASE_URL);
  try {
    const snap = await db.load();
    const check = checkBackup(snap);
    if (!check.ok) { console.error(check.problem); process.exitCode = 1; return; }
    const dir = path.join(__dirname, '..', 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `greenspot-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify(snap, null, 2), { mode: 0o600 });
    // Read the file back and check it, so a bad write is caught now.
    const again = checkBackup(JSON.parse(fs.readFileSync(file, 'utf-8')));
    if (!again.ok) { console.error('The saved file did not check out:', again.problem); process.exitCode = 1; return; }
    console.log(`Saved ${file}`);
    console.log('Counts:', again.counts);
  } finally {
    await db.close();
  }
})().catch(err => { console.error('Backup failed:', err.message); process.exitCode = 1; });
