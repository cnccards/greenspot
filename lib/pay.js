// Pay by bank and PIN debit.
// With no processor account this runs a sandbox: it approves or declines before any stock moves.
// A live processor replaces charge(). The sale stores the last four digits and a reference, never the full account.

function charge({ method, payment }) {
  if (method === 'cash') return { ok: true, processor: 'cash', live: true, status: 'recorded', ref: null, last4: null };
  const p = payment || {};
  if (method === 'pin_debit') {
    const last4 = String(p.last4 || '');
    if (!/^\d{4}$/.test(last4)) return { ok: false, error: 'Enter the last four digits of the debit card.' };
    if (!/^\d{4}$/.test(String(p.pin || ''))) return { ok: false, error: 'PIN debit needs a 4-digit PIN.' };
    if (last4 === '0000') return { ok: false, error: 'The bank declined this card. Try another card or cash.' };
    return { ok: true, processor: 'sandbox', live: false, status: 'approved', ref: `PD-${last4}`, last4 };
  }
  if (method === 'ach') {
    const account = String(p.account || '').replace(/\s+/g, '');
    if (!/^\d{6,17}$/.test(account)) return { ok: false, error: 'Pay by bank needs the account number, 6 to 17 digits.' };
    if (account.endsWith('0000')) return { ok: false, error: 'The bank declined this account. Try another account or cash.' };
    const last4 = account.slice(-4);
    return { ok: true, processor: 'sandbox', live: false, status: 'approved', ref: `PB-${last4}`, last4 };
  }
  return { ok: false, error: 'Unknown payment method.' };
}

module.exports = { charge };
