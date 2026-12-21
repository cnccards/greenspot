// Open items: what is still unconfirmed, and who closes it.
// owner 'cs'    = Green Spot CS closes it (platform or state checks, not a store's own answer).
// owner 'store' = the customer admin answers it in store setup, then CS confirms the answer.
// Nothing here changes how a store sells. Sales and delivery stay gated by the rules that already exist.

const PLATFORM_ITEMS = [
  {
    id: 'metrc_fields', owner: 'cs', states: ['MI'],
    text: 'Confirm Metrc receipt field names and login in the Michigan sandbox',
    why: 'Metrc\'s public page does not show the field names. The sandbox is the only proof. Until this is done, no real sale is sent to the state.',
  },
  {
    id: 'mi_medical_separate_accounts', owner: 'cs', states: ['MI'],
    text: 'Confirm Michigan medical and adult-use sales are tracked in separate Metrc accounts',
    why: 'Only a secondary guide says this. Confirm it with the Cannabis Regulatory Agency before a Michigan store sells medical.',
  },
  {
    id: 'ny_tracking', owner: 'cs', states: ['NY'],
    text: 'Confirm New York\'s tracking system with the Office of Cannabis Management',
    why: 'Public bulletins disagree on whether BioTrack or Metrc is in use. New York sales are not planned yet.',
  },
];

// Which platform items apply to a state.
function platformFor(state) {
  return PLATFORM_ITEMS.filter(i => !i.states || i.states.includes(state));
}

// Status of each platform item, given the CS confirmations saved so far.
function platformStatus(state, confirms) {
  return platformFor(state).map(i => ({ ...i, done: !!(confirms || {})[i.id], confirmation: (confirms || {})[i.id] || null }));
}

// A store's setup items split into the two queues: not answered yet (customer admin), and answered but not confirmed by CS.
// Input: [{ id, label, answered, confirmed }]
function storeQueues(items) {
  const toAnswer = items.filter(i => !i.answered).map(i => ({ id: i.id, label: i.label, owner: 'store', closes: 'answer' }));
  const toConfirm = items.filter(i => i.answered && !i.confirmed).map(i => ({ id: i.id, label: i.label, owner: 'cs', closes: 'confirm' }));
  return { toAnswer, toConfirm, count: toAnswer.length + toConfirm.length };
}

module.exports = { PLATFORM_ITEMS, platformFor, platformStatus, storeQueues };
