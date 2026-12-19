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
    setupDefaults: {
      concentrate_limit: { value: 24, source: 'https://cannabis.ny.gov/', text: '24 grams of concentrate per purchase (adult use).' },
      // Medical sales are exempt from state sales tax. The 3.15% medical excise is paid by the registered organization (Tax Law 490), not added to the buyer's bill. Percent answers are typed as a percentage.
      // Adult-use delivery is allowed for licensees with final OCM approval, to customers 21 and over.
      delivery_rules: { value: 'Adult-use delivery only by a licensee with final OCM approval, to customers 21 and over.', source: 'https://www.jdsupra.com/legalnews/revisiting-new-york-s-cannabis-delivery-8023155/', text: 'Adult-use delivery: final OCM approval required; buyers must be 21 or over.' },
      medical_tax_rate: { value: 0, source: 'https://tax.ny.gov/bus/mc/medical-cannabis-tax.htm', text: 'Medical sales: no sales tax charged to the buyer. The 3.15% medical excise (from June 1, 2024) is paid by the business.' },
      // Certified patients may be 18 or older; under 18 they buy through a designated caregiver. OCM summary of the 2026 amendments. CS confirms the effective date before turning medical on.
      medical_min_age: { value: 18, source: 'https://cannabis.ny.gov/system/files/documents/2026/03/summary-of-medical-bill-amendments-pdf.pdf', text: 'Certified patients 18 and over may buy with a registry ID and photo ID.' },
      medical_registry_check: { value: 'Each medical sale: staff check the certification or registry ID and a government photo ID, and confirm the registry ID in the state dispensing system before handing over.', source: 'https://cannabis.ny.gov/medical-cannabis-program-faqs' },
    },
    note: 'Adult use: 21+ only. Flower limit 3 oz (84 g) and concentrate limit 24 g per transaction, in person and online. Tax: 13% statewide (9% state excise + 4% local excise), no county or city variation. Medical sales are built at the register and for online orders. Medical delivery is left open: registered organizations handle delivery and set their own areas and fees (cannabis.ny.gov), so each store answers it. State reporting stays open until the state system is connected. Records: keep at least five years (9 NYCRR 125.13), on the licensed premises. Manual sales reports to OCM ended May 5, 2026. Sources: tax.ny.gov/bus/auc, cannabis.ny.gov. Confirm with the state or an accountant before confirming on the CS page.',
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
