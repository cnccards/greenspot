const { storeToday } = require('./storeday');
// Discount engine with explicit precedence.
//
// Precedence, applied to each line in this order:
//   1. Only rules that are active, inside their date range, and match the line.
//   2. Highest priority wins.
//   3. If priorities tie, the larger discount wins.
//   4. If that still ties, the lower rule id wins.
// Only one rule applies per line (no stacking). Every decision is explained, so staff can
// see why a discount applied and why others did not.

function matches(rule, line) {
  const t = rule.appliesTo || { type: 'all' };
  if (t.type === 'all') return true;
  if (t.type === 'sku') return (t.values || []).includes(line.sku);
  if (t.type === 'strain') return (t.values || []).includes(line.strain);
  return false;
}

function inDateRange(rule, today) {
  if (rule.startDate && today < rule.startDate) return false;
  if (rule.endDate && today > rule.endDate) return false;
  return true;
}

function amountFor(rule, price) {
  if (rule.kind === 'percent') return Math.round(price * (rule.value / 100) * 100) / 100;
  return Math.min(price, Math.round(rule.value * 100) / 100);
}

// lines: [{ sku, strain, price }]. Returns one decision per line.
// The date is the store's day (Michigan time) by default. The UTC day would start and end a deal a day early in the evening.
function evaluate(lines, rules, today = storeToday()) {
  return lines.map(line => {
    const eligible = [];
    const rejected = [];
    for (const rule of rules) {
      if (!rule.active) { rejected.push({ rule, reason: 'inactive' }); continue; }
      if (!inDateRange(rule, today)) { rejected.push({ rule, reason: 'outside its dates' }); continue; }
      if (!matches(rule, line)) { rejected.push({ rule, reason: 'does not apply to this product' }); continue; }
      eligible.push({ rule, amount: amountFor(rule, line.price) });
    }
    eligible.sort((a, b) =>
      (b.rule.priority || 0) - (a.rule.priority || 0) ||
      b.amount - a.amount ||
      a.rule.id - b.rule.id);

    const winner = eligible[0] || null;
    const explanation = winner
      ? `Applied "${winner.rule.name}" (priority ${winner.rule.priority || 0}, saves $${winner.amount.toFixed(2)}).`
      : 'No discount applies.';
    const notApplied = eligible.slice(1).map(e => ({
      id: e.rule.id, name: e.rule.name,
      reason: (e.rule.priority || 0) < (winner.rule.priority || 0)
        ? `lower priority (${e.rule.priority || 0} vs ${winner.rule.priority || 0})`
        : 'smaller discount at the same priority',
    }));

    return {
      sku: line.sku,
      strain: line.strain,
      price: line.price,
      ruleId: winner ? winner.rule.id : null,
      ruleName: winner ? winner.rule.name : null,
      discount: winner ? winner.amount : 0,
      explanation,
      notApplied,
      rejected: rejected.map(r => ({ id: r.rule.id, name: r.rule.name, reason: r.reason })),
    };
  });
}

function validateRule(body, existingId) {
  const errors = [];
  if (!body.name || typeof body.name !== 'string') errors.push('name is required');
  if (!['percent', 'fixed'].includes(body.kind)) errors.push('kind must be percent or fixed');
  const value = Number(body.value);
  if (!(value > 0)) errors.push('value must be greater than 0');
  if (body.kind === 'percent' && value > 100) errors.push('percent cannot exceed 100');
  const type = (body.appliesTo && body.appliesTo.type) || 'all';
  if (!['all', 'sku', 'strain'].includes(type)) errors.push('appliesTo.type must be all, sku or strain');
  if (type !== 'all' && !(body.appliesTo.values && body.appliesTo.values.length)) errors.push('appliesTo.values is required');
  const isDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(d + 'T12:00:00Z').toISOString().slice(0, 10) === d;
  if (body.startDate && !isDay(body.startDate)) errors.push('startDate must be a date like 2026-12-25');
  if (body.endDate && !isDay(body.endDate)) errors.push('endDate must be a date like 2026-12-25');
  if (body.startDate && body.endDate && body.startDate > body.endDate) errors.push('startDate must be before endDate');
  return {
    errors,
    rule: errors.length ? null : {
      id: existingId,
      name: body.name.trim(),
      kind: body.kind,
      value,
      appliesTo: { type, values: type === 'all' ? [] : body.appliesTo.values },
      startDate: body.startDate || null,
      endDate: body.endDate || null,
      priority: Number(body.priority) || 0,
      active: body.active !== false,
    },
  };
}

module.exports = { evaluate, validateRule };
