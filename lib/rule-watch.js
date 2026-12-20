// Flags rules that need attention: sign-offs still waiting, and sourced rules not rechecked recently.
const { RESEARCH, PENDING_RULES } = require('./jurisdictions');

const STALE_DAYS = 90;
const DAY_MS = 86400000;

function ruleAlerts(today = new Date()) {
  const alerts = [];
  const now = today.getTime();
  for (const [state, r] of Object.entries(RESEARCH)) {
    const checked = Date.parse(r.checkedOn);
    if (!Number.isFinite(checked)) continue;
    const days = Math.floor((now - checked) / DAY_MS);
    if (days > STALE_DAYS) alerts.push({ state, kind: 'stale', message: `${state} rules were last checked ${r.checkedOn}. Recheck the state source: ${r.source}` });
  }
  for (const [state, p] of Object.entries(PENDING_RULES)) {
    if (!p.signedOff) alerts.push({ state, kind: 'pending', message: `${state}: ${p.item} is waiting on ${p.waitingOn}.` });
  }
  return alerts;
}

module.exports = { ruleAlerts, STALE_DAYS };
