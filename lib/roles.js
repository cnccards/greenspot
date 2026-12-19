// Staff roles, lowest to highest. A role can do anything the roles below it can do.
//   cashier: sell at the register, manage the pickup queue, complete pickups
//   manager: adds to stock, sets discounts, merges customers, runs reports
//   owner:   manages stores, staff logins, settings, and sample data
const ROLE_RANK = { cashier: 1, manager: 2, owner: 3 };
const ROLES = Object.keys(ROLE_RANK);

function hasRole(role, minimum) {
  return (ROLE_RANK[role] || 0) >= ROLE_RANK[minimum];
}

module.exports = { ROLE_RANK, ROLES, hasRole };
