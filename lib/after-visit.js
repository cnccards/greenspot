// The note a customer gets after they leave. The store picks one:
// a thank you, a discount, both, or their own words.
// ITEM in a custom note is replaced with what they picked up.

const KINDS = ['thanks', 'discount', 'both', 'custom'];

function afterVisit({ kind = 'thanks', line = '', custom = '', item = 'your order', store = 'the shop' } = {}) {
  const bought = String(item || 'your order');
  const shop = String(store || 'the shop');
  const offer = String(line || '').trim();
  if (!KINDS.includes(kind)) return { error: 'Pick thank you, a discount, both, or your own note.' };
  if (kind === 'custom') {
    const text = String(custom || '').trim();
    if (!text) return { error: 'Write the note they should get.' };
    if (text.length > 500) return { error: 'Keep the note under 500 characters.' };
    return { subject: `A note from ${shop}`, text: text.split('ITEM').join(bought) };
  }
  if ((kind === 'discount' || kind === 'both') && !offer) return { error: 'Write the discount in one line.' };
  if (offer.length > 160) return { error: 'The thank-you line must be 160 characters or less' };
  const thanks = `Thanks for coming by.\n\nYou picked up ${bought}.`;
  if (kind === 'discount') return { subject: `A note from ${shop}`, text: `${thanks}\n\nNext time: ${offer}` };
  if (kind === 'both') return { subject: 'Thanks for coming by', text: `${thanks}\n\nIf it goes on special, we'll tell you.\n\nNext time: ${offer}` };
  return { subject: 'Thanks for coming by', text: `${thanks}\n\nIf it goes on special, we'll tell you.${offer ? `\n\n${offer}` : ''}` };
}

module.exports = { afterVisit, KINDS };
