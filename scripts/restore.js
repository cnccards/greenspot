// Puts a backup file back into the database. This replaces all current data.
// Usage: DATABASE_URL=... node scripts/restore.js backups/file.json --yes
// Stop the server before restoring, then start it again.
require('dotenv').config();
const fs = require('fs');
const { createStore } = require('../lib/store');
const { checkBackup } = require('../lib/backup');

(async () => {
  const file = process.argv[2];
  if (!process.env.DATABASE_URL || !file) { console.error('Usage: DATABASE_URL=... node scripts/restore.js <file.json> --yes'); process.exit(1); }
  const snap = JSON.parse(fs.readFileSync(file, 'utf-8'));
  const check = checkBackup(snap);
  if (!check.ok) { console.error(check.problem); process.exitCode = 1; return; }
  console.log('This backup holds:', check.counts);
  if (!process.argv.includes('--yes')) { console.log('Nothing changed. Run again with --yes to replace the current data.'); return; }
  const db = createStore(process.env.DATABASE_URL);
  try {
    await db.init();
    await db.save(JSON.stringify(snap));
    console.log('Restored. Start the server again.');
  } finally {
    await db.close();
  }
})().catch(err => { console.error('Restore failed:', err.message); process.exitCode = 1; });
