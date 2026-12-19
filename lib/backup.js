// Checks that a backup file holds a complete Green Spot snapshot before anyone relies on it.
// Used by scripts/backup.js and scripts/restore.js, and by the backup test.
const REQUIRED_LISTS = ['inventory', 'customers', 'orders', 'staff', 'stores', 'roles'];

function checkBackup(snap) {
  if (!snap || typeof snap !== 'object') return { ok: false, problem: 'The file is not a Green Spot backup.' };
  const missing = REQUIRED_LISTS.filter(k => !Array.isArray(snap[k]));
  if (missing.length) return { ok: false, problem: `The backup is missing: ${missing.join(', ')}` };
  if (!snap.counters || typeof snap.counters !== 'object') return { ok: false, problem: 'The backup has no counters.' };
  return {
    ok: true,
    counts: {
      stores: snap.stores.length,
      staff: snap.staff.length,
      products: snap.inventory.length,
      customers: snap.customers.length,
      orders: snap.orders.length,
    },
  };
}

module.exports = { checkBackup };
