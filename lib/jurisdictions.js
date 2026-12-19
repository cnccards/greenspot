// Per-state rules that apply to one store. Each dispensary sets its own state, so these rules
// follow the store, not Green Spot as a company.
//
// Every value here is a PLACEHOLDER until a licensed professional verifies it for that state.
// `verified` stays false, and the app labels placeholder values wherever they reach staff or receipts.
// `traceability` records the system our research notes say the state uses. Confirm it with the state.

const PLACEHOLDER = {
  ageMin: 21,                      // placeholder: confirm each state's age rule
  onlinePurchaseLimitGrams: 28,    // placeholder: confirm each state's purchase limit
  taxRate: 0.15,                   // placeholder: real rates include excise and sales tax
};

const KNOWN_TRACEABILITY = {
  NY: { system: 'metrc', note: 'Our research notes: Metrc. Vendor approval goes through api-info@metrc.com.' },
  FL: { system: 'biotrack', note: 'Our research notes: BioTrack API connection for licensees.' },
};

// Research suggestions from public sources. They prefill the CS confirmation form and are NOT used for sales
// until Green Spot confirms them for the store. Each one names its source and any open dispute.
const RESEARCH = {
  NY: {
    ageMin: 21,
    onlinePurchaseLimitGrams: 84,
    concentrateLimitGrams: 24,
    taxRate: 0.13,
    source: 'https://www.tax.ny.gov/bus/auc/',
    checkedOn: '2026-12-19',
    note: 'Adult use: 21+ only. Flower limit 3 oz (84 g) and concentrate limit 24 g per transaction, in person and online. Tax: 13% statewide (9% state excise + 4% local excise), no county or city variation. Medical sales and delivery are not built yet. Sources: tax.ny.gov/bus/auc, cannabis.ny.gov. Confirm with the state or an accountant before confirming on the CS page.',
  },
};

const STATE_NAMES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
  DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
  IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts',
  MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada',
  NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota',
  OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota',
  TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia',
  WI: 'Wisconsin', WY: 'Wyoming',
};

function isStateCode(code) {
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(STATE_NAMES, code.toUpperCase());
}

// Rules for a store's state. With no state set, returns placeholders marked as not configured.
function rulesFor(code) {
  const state = code ? String(code).toUpperCase() : null;
  const known = state && isStateCode(state);
  return {
    state: known ? state : null,
    stateName: known ? STATE_NAMES[state] : null,
    configured: !!known,
    ...PLACEHOLDER,
    verified: false,
    traceability: known && KNOWN_TRACEABILITY[state] ? KNOWN_TRACEABILITY[state] : { system: null, note: 'Not researched yet' },
    suggested: known && RESEARCH[state] ? RESEARCH[state] : null,
  };
}

module.exports = { rulesFor, isStateCode, STATE_NAMES, PLACEHOLDER, RESEARCH };
