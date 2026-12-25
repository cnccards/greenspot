// Setup questions for each store. The owner (or an admin during onboarding) answers them with a source.
// Green Spot CS confirms each answer. Only confirmed answers change how the store sells.
// Nothing here is legal advice: each answer is the store's own statement, checked by Green Spot CS.

const ITEMS = [
  {
    id: 'medical_tax_rate', kind: 'percent', label: 'Medical sales tax rate (%)',
    help: 'The combined tax the state charges on a medical sale at this store. Use the state\'s official figure.',
    needed_for: 'medical',
  },
  {
    id: 'medical_registry_check', kind: 'text', label: 'How you check registry IDs',
    help: 'Describe how staff confirm a patient or caregiver registry ID, for example the state verification tool and the card or certification you check.',
    needed_for: 'medical',
  },
  {
    id: 'medical_min_age', kind: 'choice', label: 'Do you sell medical to registered patients aged 18 to 20?',
    help: 'Answer only with what the state allows for your license. Pick 21 if you are not sure, and confirm later.',
    choices: [{ value: 21, label: 'No, 21 and over only' }, { value: 18, label: 'Yes, 18 and over with a registry ID' }],
    needed_for: 'medical',
  },
  {
    id: 'medical_delivery', kind: 'yesno', label: 'Does this store deliver medical orders?',
    help: 'Answer No unless the state permits medical delivery for your license.',
    needed_for: 'medical_delivery',
  },
  {
    id: 'delivery_procedure', kind: 'yesno', label: 'Has your state regulator approved your delivery procedure?',
    help: 'Michigan requires approval of the delivery procedure before any delivery. Answer No until you have the approval in writing. Source: Mich. Admin. Code R 420.207.',
    needed_for: 'delivery',
  },
  {
    id: 'delivery_rules', kind: 'text', label: 'Delivery areas, hours, and handoff rules',
    help: 'The towns or ZIP codes you deliver to, your hours, and how the driver checks ID at the door.',
    needed_for: 'delivery',
  },
  {
    id: 'concentrate_limit', kind: 'number', label: 'Concentrate limit per transaction (grams)',
    help: 'The state limit for concentrates per transaction. Enter the official figure. Lots not tagged as flower count against this limit.',
    min: 1, max: 1000, needed_for: 'always',
  },
  {
    id: 'edible_limit', kind: 'number', label: 'Edible limit per transaction (milligrams of THC)',
    help: 'The state limit for edibles per transaction, in milligrams of THC. Enter the official figure. Until it is confirmed, edibles cannot be sold at this store.',
    min: 1, max: 100000, needed_for: 'always',
  },
  {
    id: 'state_reporting', kind: 'text', label: 'How sales are reported to the state',
    help: 'The inventory tracking system this store uses, and who keeps it. New York seed-to-sale is Metrc (OCM bulletin, January 2026). Enter your vendor name here.',
    needed_for: 'state_tracking',
  },
  {
    id: 'tracking_access', kind: 'text', label: 'Tracking vendor access (vendor, account ID, sandbox test passed)',
    help: 'Who holds the state tracking account, the account ID, and whether the sandbox test passed. Green Spot can only connect once this is filled in.',
    needed_for: 'state_tracking',
  },
];

const ITEM_IDS = ITEMS.map(i => i.id);

// Validates one answer. Returns { value } or { error }.
function parseAnswer(item, raw) {
  if (item.kind === 'percent') {
    const n = Number(raw);
    if (!(n >= 0) || n > 50) return { error: 'Enter a percentage between 0 and 50' };
    return { value: n / 100 };
  }
  if (item.kind === 'number') {
    const n = Number(raw);
    if (!(n >= item.min) || n > item.max) return { error: `Enter a number from ${item.min} to ${item.max}` };
    return { value: n };
  }
  if (item.kind === 'yesno') {
    if (typeof raw !== 'boolean') return { error: 'Answer yes or no' };
    return { value: raw };
  }
  if (item.kind === 'choice') {
    const match = item.choices.find(c => c.value === Number(raw));
    if (!match) return { error: 'Pick one of the choices' };
    return { value: match.value };
  }
  const text = String(raw || '').trim();
  if (text.length < 3) return { error: 'Add a short answer' };
  return { value: text.slice(0, 500) };
}

// The confirmed value for a store, or undefined when the answer is missing or not confirmed yet.
function confirmedValue(st, id) {
  const a = ((st && st.setup) || {})[id];
  return a && a.confirmedAt ? a.value : undefined;
}

// Missing confirmations for a feature, as a list of readable labels.
function missingFor(st, needs) {
  return ITEMS.filter(i => (i.needed_for === needs) && confirmedValue(st, i.id) === undefined).map(i => i.label);
}

module.exports = { ITEMS, ITEM_IDS, parseAnswer, confirmedValue, missingFor };
