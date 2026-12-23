// Provider-neutral payments. Each store picks ONE payment provider in its settings.
// A provider decides which payment methods it can take and how a sale is approved.
// Card and bank details are never sent to Green Spot under the 'terminal' provider: the store's own
// terminal or processor collects them and gives back an approval code, which is all that is recorded.

const PROVIDERS = {
  cash: { label: 'Cash only', methods: ['cash'], demoOnly: false,
    describe: 'Cash sales only. Nothing is connected.' },
  terminal: { label: 'Store card terminal or bank processor', methods: ['pin_debit', 'ach'], demoOnly: false,
    describe: 'The store runs its own terminal or processor account. Staff enter the approval code it prints. Card and bank numbers are never entered here.' },
  sandbox: { label: 'Test payments (demo only)', methods: ['pin_debit', 'ach'], demoOnly: true,
    describe: 'Pretend approvals for the demo site. Never use on a live store.' },
};

const PROVIDER_IDS = Object.keys(PROVIDERS);

function listProviders({ demo }) {
  return PROVIDER_IDS.map(id => ({ id, label: PROVIDERS[id].label, methods: PROVIDERS[id].methods, describe: PROVIDERS[id].describe, available: !PROVIDERS[id].demoOnly || !!demo }));
}

// Returns an error string, or null when the provider may be chosen.
function chooseError(id, { demo }) {
  if (!PROVIDERS[id]) return `Pick one provider: ${PROVIDER_IDS.join(', ')}`;
  if (PROVIDERS[id].demoOnly && !demo) return 'Test payments are only available on the demo site.';
  return null;
}

// Can this store take this method through its chosen provider? No provider chosen means cash only.
function providerAllows(store, method) {
  // Cash never goes through a provider, so every store can take it. A provider only decides the card and bank methods.
  if (method === 'cash') return true;
  const id = (store && store.paymentProvider) || 'cash';
  return (PROVIDERS[id] || { methods: [] }).methods.includes(method);
}

// Approves a sale under the store's provider. Returns { ok, ... } the same shape the checkout already uses.
function takeTerminalPayment({ method, payment }) {
  const p = payment || {};
  const code = String(p.approvalCode || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{4,12}$/.test(code)) return { ok: false, error: 'Enter the approval code the terminal or bank printed for this sale.' };
  const last4 = /^\d{4}$/.test(String(p.last4 || '')) ? String(p.last4) : null;
  return { ok: true, processor: 'terminal', live: true, status: 'approved', ref: code, last4, method };
}

module.exports = { PROVIDERS, PROVIDER_IDS, listProviders, chooseError, providerAllows, takeTerminalPayment };
