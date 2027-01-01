// Company controls a larger operator asks for before they sign: password rules,
// a batch of stores, and a view of live logins that never includes the session token.

function passwordProblem(password, policy = {}) {
  const min = Number.isInteger(policy.minLength) ? policy.minLength : 8;
  if (typeof password !== 'string' || password.length < min || password.length > 200) {
    return min <= 8 ? 'Password must be at least 8 characters' : `Password must be ${min} to 200 characters`;
  }
  if (policy.requireMix && !(/[A-Za-z]/.test(password) && /\d/.test(password))) {
    return 'Password needs a letter and a number';
  }
  return null;
}

function policyProblem(body) {
  const minLength = Number(body && body.minLength);
  if (!Number.isInteger(minLength) || minLength < 8 || minLength > 64) return 'Minimum length must be a whole number from 8 to 64';
  if (typeof (body && body.requireMix) !== 'boolean') return 'Say whether a letter and a number are required';
  return null;
}

function planStoreBatch(rows, existingNames = []) {
  if (!Array.isArray(rows)) return { error: 'Send a list of stores' };
  if (!rows.length) return { error: 'Send at least one store' };
  if (rows.length > 25) return { error: 'Add up to 25 stores at a time' };
  const seen = new Set(existingNames.map(n => String(n || '').trim().toLowerCase()).filter(Boolean));
  const problems = [];
  const stores = [];
  rows.forEach((row, i) => {
    const name = String((row && row.name) || '').trim();
    const key = name.toLowerCase();
    if (!name || name.length > 80) problems.push({ row: i + 1, error: 'Store name must be 1 to 80 characters' });
    else if (seen.has(key)) problems.push({ row: i + 1, error: `A store named "${name}" is already on the list` });
    else {
      seen.add(key);
      stores.push({ name, state: row.state, address: row.address });
    }
  });
  if (problems.length) return { error: problems[0].error, problems };
  return { stores };
}

function publicSessions(sessions, staff, currentHash, now = new Date()) {
  return (sessions || [])
    .filter(s => s && !s.supportGrantId && new Date(s.expiresAt) > now)
    .map(s => {
      const member = (staff || []).find(m => m.id === s.staffId);
      return {
        id: s.id,
        staffId: s.staffId,
        name: member ? member.name : 'Former login',
        email: member ? member.email : null,
        createdAt: s.createdAt || null,
        expiresAt: s.expiresAt,
        current: !!currentHash && s.tokenHash === currentHash,
      };
    });
}

function launchChecks(env = {}) {
  return {
    onThisCopy: [
      { id: 'database', label: 'A database is connected', done: !!env.DATABASE_URL, need: 'Set DATABASE_URL on the host so a restart does not wipe the stores.' },
      { id: 'email', label: 'Email can send', done: !!(env.RESEND_API_KEY && env.EMAIL_FROM), need: 'Set RESEND_API_KEY, EMAIL_FROM, and SUPPORT_EMAIL.' },
      { id: 'site', label: 'The public site address is set', done: !!env.PUBLIC_ORIGIN, need: 'Set PUBLIC_ORIGIN to the https address, with no slash at the end. Reset links use it.' },
      { id: 'demo', label: 'Demo mode is off', done: String(env.DEMO_MODE || '').toLowerCase() === 'off', need: 'Set DEMO_MODE to off and DEMO_DATA to off before a real store uses this copy.' },
      { id: 'supportKey', label: 'The support key is set', done: !!env.ADMIN_TOKEN, need: 'Set ADMIN_TOKEN. Store staff never receive this key.' },
    ],
    beforeAContract: [
      { id: 'hosting', label: 'Paid hosting that stays awake', need: 'A free host sleeps. A chain will ask about this before they sign.' },
      { id: 'monitor', label: 'An outside uptime check', need: 'Point a monitor at /api/v1/status every 5 minutes. The status page only counts since the last start.' },
      { id: 'tracking', label: 'The store’s own state tracking account', need: 'The format check is not the state. No sale is sent until the store connects its account.' },
      { id: 'terms', label: 'Terms and a privacy page a lawyer has read', need: 'Drafts exist in the docs. They are not published, and they are not a contract.' },
      { id: 'review', label: 'A security review', need: 'There is no SOC 2 report. Do not tell a buyer there is one.' },
      { id: 'price', label: 'A written price for more than one store', need: 'The public list is $299 a month for the first store and $249 for each store after. A year paid up front is 10% less. A signed deal can differ. Payments and hardware are not in that price.' },
    ],
  };
}

module.exports = { passwordProblem, policyProblem, planStoreBatch, publicSessions, launchChecks };
