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
  MI: { system: 'metrc', note: 'Michigan CRA disciplinary notices cite Metrc compliance. Confirm with the CRA.' },
  IL: { system: 'illinois-cannabis-tracking-system', note: 'Illinois Cannabis Tracking System (state). Confirm vendor setup with IDFPR.' },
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
      // Certified patients may be 18 or older; under 18 they buy through a designated caregiver. Bill S3294A, signed November 21, 2025 (Chapter 544); OCM summary of the amendments.
      medical_min_age: { value: 18, source: 'https://cannabis.ny.gov/system/files/documents/2025/11/medical-cannabis-bill-release.pdf', text: 'Certified patients 18 and over may buy with a registry ID and photo ID.' },
      medical_registry_check: { value: 'Each medical sale: staff check the certification or registry ID and a government photo ID, and confirm the registry ID in the state dispensing system before handing over.', source: 'https://cannabis.ny.gov/medical-cannabis-program-faqs' },
    },
    note: 'Adult use: 21+ only. Flower limit 3 oz (84 g) and concentrate limit 24 g per transaction, in person and online. Tax: 13% statewide (9% state excise + 4% local excise), no county or city variation. Medical sales are built at the register and for online orders. Medical delivery is left open: registered organizations handle delivery and set their own areas and fees (cannabis.ny.gov), so each store answers it. State reporting stays open until the state system is connected. Records: keep at least five years (9 NYCRR 125.13), on the licensed premises. Manual sales reports to OCM ended May 5, 2026. Sources: tax.ny.gov/bus/auc, cannabis.ny.gov. Confirm with the state or an accountant before confirming on the CS page.',
  },
  MI: {
    ageMin: 21,
    onlinePurchaseLimitGrams: 70,    // 2.5 ounces per transaction, rounded down
    concentrateLimitGrams: 15,
    source: 'https://www.michigan.gov/taxes/business-taxes/wholesale-marihuana-tax',
    checkedOn: '2026-12-19',
    setupDefaults: {
      concentrate_limit: { value: 15, source: 'https://sfa.senate.michigan.gov/Publications/Notes/2019Notes/NotesSpr19er.pdf', text: 'Up to 15 grams of concentrate per purchase (adult use).' },
      medical_registry_check: { value: 'Each medical sale: staff check the registry card and a government photo ID, and confirm the card in the state verification system before handing over.', source: 'https://www.law.cornell.edu/regulations/michigan/Mich-Admin-Code-R-420-207' },
    },
    note: 'Adult use: 21+ only, up to 2.5 oz per transaction, with no more than 15 g of concentrate. Medical: up to 2.5 oz per day and 10 oz per month (secondary guide; CRA to confirm). Taxes at retail: 10% adult-use excise plus 6% sales tax. The 24% wholesale tax (since January 1, 2026) is paid on adult-use wholesale sales and does not apply to medical. A court is reviewing the wholesale tax. Metrc is the tracking system. Medical card check goes through the state verification system. Medical delivery is left open: it needs CRA approval of the store\'s delivery procedure and customer consent, so each store answers it. Still open for the owner or CS: medical age, medical sales tax, record retention period, and the CRA rules rewrite (approved May 2026, moving to the legislature).',
  },
  AK: {
    ageMin: 21,
    source: 'https://dutchie.com/business/state-laws/alaska',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Adult use: 21+. Alaska taxes cannabis at the cultivation level (per-ounce excise), not a statewide retail sales tax. A bill to change this to a 6% sales tax is pending in the legislature, so the owner or CS confirms tax at setup. Store limit: no more than 1 oz per day, per the Dutchie state guide (secondary; confirm with the Marijuana Control Board). Traceability: Metrc, per the same guide. Open for the owner or CS: medical rules, delivery, and record retention. Sources: commerce.alaska.gov (AMCO).',
  },
  AZ: {
    ageMin: 21,
    source: 'https://azdor.gov/business/transaction-privilege-tax/adult-use-marijuana',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Adult use: 21+. Taxes: 5.6% state transaction privilege tax plus county and city rates, and a 16% marijuana excise tax on adult-use sales only. Medical sales have the 5.6% tax and no excise tax. Purchase limit: 1 oz, with at most 5 g of concentrate, per a secondary guide (confirm with ADHS). There is no state seed-to-sale system for adult use; licensees file a monthly MET-1 report with the Arizona Department of Revenue. Open for the owner or CS: medical card check, delivery, and record retention. Sources: azdor.gov, ADHS.',
  },
  CA: {
    ageMin: 21,
    source: 'https://cdtfa.ca.gov/industry/cannabis/retailers.htm',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Adult use: 21+. Taxes: a 15% cannabis excise tax on retail sales, in effect since October 1, 2025, plus regular sales tax. The state adjusts the excise rate every two years, so check it before each new store is confirmed. Retailers must show the excise tax separately on the receipt. Open for the owner or CS: purchase limits, delivery, medical rules, tracking vendor, and record retention. Sources: cdtfa.ca.gov, Revenue and Taxation Code 34011.2.',
  },
  CO: {
    ageMin: 21,
    source: 'https://tax.colorado.gov/marijuana-taxes',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Adult use: 21+. Taxes: a 15% retail marijuana sales tax, on top of the 2.9% state sales tax and local sales taxes, plus a 15% excise tax on transfers between licensees. The excise tax now uses average market rates, under rules adopted in 2026, so check the current rates before confirming. Possession limit: 1 oz; the store purchase limit is open for the owner or CS to confirm. Traceability: Metrc, per the state\'s Metrc page. Open for the owner or CS: medical rules, delivery, and record retention. Sources: tax.colorado.gov, leg.colorado.gov.',
  },
  IL: {
    ageMin: 21,
    source: 'https://tax.illinois.gov/research/taxinformation/other/cannabis-taxes.html',
    checkedOn: '2026-12-19',
    setupDefaults: {
      medical_registry_check: { value: 'Each medical sale: staff confirm the patient\'s registry number in the state verification system and record the dispensary\'s registry number before handing over.', source: 'https://www.ilga.gov/commission/jcar/admincode/068/068012900G04300R.html' },
    },
    note: 'Adult use: 21+ only (state cannabis law). Medical cannabis is not subject to the purchaser excise tax. Since September 10, 2026, adult-use dispensaries may opt in to a medical dispensary license (IDFPR); the store must hold that license before serving patients, so the owner answers whether they have it. Medical patients are checked in the state verification system, and sales are tracked in the Illinois Cannabis Tracking System. Left open for the owner or CS: purchase limits (SB 3222 changed possession limits), adult-use and medical tax rates, medical age, and medical delivery (a delivery bill was introduced, not confirmed as law). Sources: tax.illinois.gov, idfpr.illinois.gov, ilga.gov.',
  },
  CT: {
    source: 'https://portal.ct.gov/drs/taxes/cannabis/cannabis-tax',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Taxes: a statewide cannabis tax of 10.75% of gross receipts, effective October 1, 2026, replacing the old THC-based tax. Sales tax (6.35% per the state example) and a local municipal tax of up to 3% also apply. Open for the owner or CS: age limit, purchase limit, medical rules, delivery, tracking vendor, and record retention. Source: portal.ct.gov (Department of Revenue Services).',
  },
  DE: {
    ageMin: 21,
    source: 'https://revenue.delaware.gov/frequently-asked-questions/Marijuana-Establishments-and-Retail-Tax-faqs',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Adult use: 21+. Tax: a 15% retail marijuana tax on the sales price, collected by the store. Medical patients who show a valid registry card are exempt. Tracking: the state system is DEC3S. Open for the owner or CS: purchase limit (the state guide did not list it), delivery, and record retention. Sources: revenue.delaware.gov, Office of the Marijuana Commissioner.',
  },
  ME: {
    ageMin: 21,
    source: 'https://www.maine.gov/dafs/ocp/open-data/adult-use/retail-sales',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Adult use: 21+ (Office of Cannabis Policy). Taxes: sales tax of 14% on adult-use sales since January 1, 2026, per Maine Revenue Services. Excise rates changed in 2025 and the owner or CS must confirm the current excise rate. Open for the owner or CS: purchase limit, medical rules, delivery, tracking vendor, and record retention.',
  },
  MD: {
    source: 'https://www.marylandcomptroller.gov/content/dam/mdcomp/md/media/2026/06-16-2026-maryland-collects-26-million-in-cannabis-tax-revenue-from-january-to-march.pdf',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Taxes: a 12% sales and use tax on adult-use retail sales, since July 1, 2025, per the Comptroller. Cannabis Administration (MCA) is the regulator. The 12 g single-transaction limit for vaporizer and concentrate products comes from 2023 MCA guidance and is open for the owner or CS to confirm. Open for the owner or CS: age, delivery, tracking vendor, and record retention.',
  },
  MA: {
    source: 'https://masscannabiscontrol.com/state-local-government/cannabis-revenue/',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Adult use: legal. Taxes: 6.25% state sales tax plus a 10.75% state excise tax on adult-use sales. Medical sales are tax free. Cities and towns may add a local tax of up to 3%. Tracking: Metrc, per the Cannabis Control Commission. Ballot Question 8, which would have ended retail sales, was rejected on November 3, 2026 (unofficial result of about 76% no). The legislature also doubled the possession limit in 2026, so the owner or CS confirms the current purchase limit. Open for the owner or CS: age, medical rules, and delivery.',
  },
  MN: {
    source: 'https://www.dutchie.com/business/state-laws/minnesota',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Adult use and medical are both legal. Regulator: Office of Cannabis Management. Tracking: Metrc (secondary guide; confirm with OCM). The new cannabis tax rate is open for the owner or CS to confirm against the Department of Revenue. Law change: the streamlined medical and adult-use supply chain takes effect January 1, 2027. Open for the owner or CS: age, purchase limits, delivery, and record retention.',
  },
  MO: {
    source: 'https://dor.mo.gov/taxation/business/marijuana.html',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Adult use: 21+. Taxes: 6% state adult-use tax plus local sales tax; local governments may add up to 3%. Medical sales carry a 4% tax. Regulator: Department of Health and Senior Services, Division of Cannabis Regulation. Tracking: Metrc (secondary guide). Purchase limits differ across sources, so the owner or CS confirms the adult-use and medical limits. Open for the owner or CS: delivery and record retention.',
  },
  MT: {
    ageMin: 21,
    source: 'https://revenue.mt.gov/cannabis/education/legal-is-legit',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Adult use: 21+ (secondary law summary). The store checks photo ID for every adult-use sale. Taxes: 20% on adult-use sales and 4% on medical sales, plus local option tax of up to 3%. Limit: a daily purchase limit equal to the personal possession limit, which is 1 oz (Department of Revenue). Tracking: Metrc (secondary guide). Open for the owner or CS: delivery, medical rules, and record retention.',
  },
  NV: {
    source: 'https://tax.nv.gov/tax-types/cannabis-tax',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Taxes: a 10% retail excise tax on adult-use sales. Sales to medical cardholders are not subject to the 10% tax. A 15% wholesale excise tax is paid at the cultivation level. Tracking: Metrc, per the Cannabis Compliance Board. A state study may change the retail tax, so the owner or CS confirms the rate before launch. Open for the owner or CS: sales tax, purchase limit, age, and delivery.',
  },
  NJ: {
    ageMin: 21,
    source: 'https://www.nj.gov/cannabis/resources/faqs/general',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Adult use: 21+. Sales tax: 6.625% on retail cannabis. Medical patients pay no state sales tax, though a municipality may charge up to 2%. A Social Equity Excise Fee of one third of 1% of the statewide average ounce price also applies. Possession: up to 6 oz; per-transaction limit is about 1 oz (secondary guide; confirm with the Cannabis Regulatory Commission). Tracking: Metrc. Open for the owner or CS: delivery and record retention.',
  },
  NM: {
    ageMin: 21,
    source: 'https://www.rld.nm.gov/cannabis/cannabis-in-new-mexico/faqs/',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Adult use: 21+. Regulator: Cannabis Control Division. Excise tax: a cannabis excise tax on adult-use sales that changes each July 1 (13% from July 1, 2025 to June 30, 2026, per statute). The owner or CS confirms the current rate. Medical patients are not charged the excise tax up to their monthly medical limit. Tracking: BioTrack (secondary guide). Open for the owner or CS: purchase limits (sources conflict), delivery, and record retention.',
  },
  OH: {
    ageMin: 21,
    source: 'https://codes.ohio.gov/ohio-revised-code/section-3796.40',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Adult use: 21+. Taxes: 10% adult-use excise tax, plus state sales tax of 5.75% and local sales tax of up to 2.25%. Limits: 2.5 oz per day from a dispensary, and up to 15 g of adult-use extract (Ohio Moritz Law summary). Senate Bill 56 changes take effect December 31, 2026, so the owner or CS confirms the current rules. Open for the owner or CS: tracking vendor, delivery, and record retention.',
  },
  OR: {
    source: 'https://www.oregon.gov/dor/programs/businesses/pages/marijuana.aspx',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Taxes: a 17% statewide tax on recreational sales, plus up to 3% local tax in some places (Department of Revenue). Limit: 2 oz of usable marijuana per sale or per day (OLCC poster, rev. 2024). Tracking: Metrc (secondary guide). OLCC has 2026 rule changes in progress, so the owner or CS confirms current rules. Open for the owner or CS: age, delivery, and record retention.',
  },
  RI: {
    source: 'https://webserver.rilegislature.gov/Statutes/TITLE21/21-28.11/21-28.11-13.htm',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Taxes: state sales tax, a 10% state cannabis excise tax, and a 3% local cannabis excise tax (Rhode Island General Laws 21-28.11-13). Medical sales are exempt from the excise taxes. Adult-use limit: 1 oz (secondary guide). Tracking: Metrc (secondary guide). Regulator: Cannabis Control Commission. Open for the owner or CS: age, exact sales tax rate, medical limit, delivery, and record retention.',
  },
  VT: {
    source: 'https://tax.vermont.gov/es/node/8100',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Taxes: a 14% cannabis excise tax on retail sales (Department of Taxes, updated August 2026) and a 6% sales tax. Local option tax may apply. Regulator: Cannabis Control Board. A 2026 Senate bill proposed lowering the excise to 10% and raising the transaction limit to 2 oz; the owner or CS confirms the final enacted rates and limits. Open for the owner or CS: age, purchase limit, tracking vendor, delivery, and record retention.',
  },
  WA: {
    source: 'https://www.law.cornell.edu/regulations/washington/WAC-314-55-089',
    checkedOn: '2026-12-19',
    setupDefaults: {},
    note: 'Taxes: a 37% cannabis excise tax on the selling price of retail sales, paid to the Liquor and Cannabis Board (WAC 314-55-089). Retail sales tax also applies, separately from the excise. Medical patients with a recognition card are exempt from the excise tax (RCW 69.50.535). Regulator: Liquor and Cannabis Board. Open for the owner or CS: age, purchase limit, tracking vendor, delivery, and record retention.',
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

// Which states can have a store that sells cannabis. Source: Pew Research Center chart of state
// cannabis laws (NCSL data), as of May 2026. Only adult-use states can be set up for now. Medical-only
// and no-market states stay locked until their own medical rules are built and reviewed.
const SALES_SOURCE = 'https://www.pewresearch.org/chart/nearly-half-of-states-have-legalized-recreational-marijuana-use/';
const SALES_CHECKED_ON = '2026-12-19';
// DC is not listed: retail sales there are not confirmed yet, so it stays locked until sourced.
// Virginia is not listed: retail sales start July 1, 2027 (see FUTURE_SALES below).
const ADULT_USE_STATES = ['AK', 'AZ', 'CA', 'CO', 'CT', 'DE', 'IL', 'ME', 'MD', 'MA', 'MI', 'MN', 'MO', 'MT', 'NV', 'NJ', 'NM', 'NY', 'OH', 'OR', 'RI', 'VT', 'WA'];
const FUTURE_SALES = { VA: 'Virginia retail cannabis sales start July 1, 2027, so a store there cannot be set up yet.' };
const MEDICAL_ONLY_STATES = ['AL', 'AR', 'FL', 'HI', 'KY', 'LA', 'MS', 'NE', 'NH', 'ND', 'OK', 'PA', 'SD', 'TX', 'UT', 'WV'];

function saleStatus(code) {
  const state = String(code || '').toUpperCase();
  if (ADULT_USE_STATES.includes(state)) return 'adult-use';
  if (MEDICAL_ONLY_STATES.includes(state)) return 'medical-only';
  return 'not-legal';
}

// A message for a state where a store cannot be set up yet, or null when the state is open.
function salesBlockedReason(code) {
  const state = String(code || '').toUpperCase();
  if (!isStateCode(state)) return null;
  if (FUTURE_SALES[state]) return FUTURE_SALES[state];
  const status = saleStatus(state);
  if (status === 'adult-use') return null;
  if (status === 'medical-only') return `${STATE_NAMES[state]} is medical-only. Green Spot support sets up medical-only stores after review, so this store cannot be set up here yet.`;
  return `Cannabis sales are not legal in ${STATE_NAMES[state]} yet, so a store there cannot be set up.`;
}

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

module.exports = { rulesFor, isStateCode, STATE_NAMES, PLACEHOLDER, RESEARCH, saleStatus, salesBlockedReason, ADULT_USE_STATES, MEDICAL_ONLY_STATES, SALES_SOURCE, SALES_CHECKED_ON };
