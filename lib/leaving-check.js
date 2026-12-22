// "Can I leave?" check. Looks at the full export and confirms each part of the business is in it,
// with the same count as the live system. Pure function: give it the export and the live counts.
const AREAS = [
  { key: 'inventory', label: 'Products and stock' },
  { key: 'customers', label: 'Customers' },
  { key: 'orders', label: 'Sales and receipts' },
  { key: 'discounts', label: 'Discount rules' },
  { key: 'staff', label: 'Staff' },
  { key: 'stores', label: 'Stores and their rules' },
  { key: 'complianceRecords', label: 'Compliance record' },
  { key: 'cashCloses', label: 'End-of-day cash counts' },
  { key: 'auditLog', label: 'Audit log' },
];

function leavingCheck(exported, live) {
  const areas = AREAS.map(({ key, label }) => {
    const exportedCount = Array.isArray(exported[key]) ? exported[key].length : null;
    const liveCount = Array.isArray(live[key]) ? live[key].length : 0;
    const included = exportedCount !== null && exportedCount === liveCount;
    return { key, label, exported: exportedCount, live: liveCount, included };
  });
  const company = !!(exported.company && typeof exported.company === 'object');
  const rows = [...areas, { key: 'company', label: 'Business name and settings', included: company, exported: company ? 1 : 0, live: 1 }];
  return { passed: rows.every(r => r.included), areas: rows };
}

module.exports = { leavingCheck, AREAS };
