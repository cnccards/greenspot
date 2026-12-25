// What a staff login can do is set by its role. Owners can change every role except Owner,
// and can create their own roles from this list of permissions.
const PERMISSIONS = {
  sell: 'Sell at the register',
  refunds: 'Void sales and process returns',
  pickup: 'Handle pickups and complete online orders',
  stock_edit: 'Add and change stock',
  discounts_edit: 'Set discounts',
  customers_edit: 'Merge and edit customers',
  reports_view: 'See sales reports and reorder suggestions',
  stores_manage: 'Add and change stores',
  staff_manage: 'Add and change staff logins',
  roles_manage: 'Create and change roles',
  settings_manage: 'Change settings and connections',
  sample_data_manage: 'Load and remove sample data',
};
const ALL_PERMISSIONS = Object.keys(PERMISSIONS);

const STORE_MANAGER_PERMISSIONS = ['sell', 'refunds', 'pickup', 'stock_edit', 'discounts_edit', 'customers_edit', 'reports_view'];

// Built-in roles can be given to anyone. The Owner role cannot be changed, so the company always has full control.
const BUILT_IN_ROLES = [
  { id: 'owner', name: 'Owner', permissions: ALL_PERMISSIONS, builtIn: true },
  { id: 'district_manager', name: 'District manager', permissions: STORE_MANAGER_PERMISSIONS, builtIn: true },
  { id: 'manager', name: 'Store manager', permissions: STORE_MANAGER_PERMISSIONS, builtIn: true },
  { id: 'cashier', name: 'Cashier', permissions: ['sell', 'pickup'], builtIn: true },
];

const OWNER_ROLE = 'owner';

function hasPermission(permissions, permission) {
  return Array.isArray(permissions) && permissions.includes(permission);
}

// Built-in roles always exist. Owners can change the permissions of every role except Owner.
// Custom roles are kept as saved.
function mergeBuiltIns(saved) {
  const list = saved || [];
  const builtIns = BUILT_IN_ROLES.map(b => {
    if (b.id === OWNER_ROLE) return { ...b, permissions: ALL_PERMISSIONS, storeIds: null };
    const existing = list.find(r => r.id === b.id);
    return {
      ...b,
      permissions: existing && Array.isArray(existing.permissions) ? existing.permissions : b.permissions,
      storeIds: existing && Array.isArray(existing.storeIds) ? existing.storeIds : null,
    };
  });
  const builtInIds = new Set(BUILT_IN_ROLES.map(b => b.id));
  return [...builtIns, ...list.filter(r => !builtInIds.has(r.id))];
}

module.exports = { PERMISSIONS, ALL_PERMISSIONS, BUILT_IN_ROLES, OWNER_ROLE, hasPermission, mergeBuiltIns };
