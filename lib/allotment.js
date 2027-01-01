// Purchase limit / allotment tracking (flower, concentrate, etc.)
// Helps enforce state rules similar to Dutchie checkout limits.

function remainingAllotment(customer, category, rules) {
  const used = (customer && customer.allotmentUsed && customer.allotmentUsed[category]) || 0;
  const limit = (rules && rules[category]) || 28; // default grams
  return Math.max(0, limit - used);
}

function recordAllotment(customer, category, grams) {
  if (!customer.allotmentUsed) customer.allotmentUsed = {};
  customer.allotmentUsed[category] = (customer.allotmentUsed[category] || 0) + grams;
  return customer.allotmentUsed[category];
}

function checkAllotment(customer, category, grams, rules) {
  const remaining = remainingAllotment(customer, category, rules);
  if (grams > remaining) {
    return { ok: false, remaining, message: `Would exceed ${category} allotment. ${remaining}g remaining.` };
  }
  return { ok: true, remaining: remaining - grams };
}

module.exports = { remainingAllotment, recordAllotment, checkAllotment };
