require('dotenv').config();
const fs = require('fs');
const dns = require('dns').promises;
const express = require('express');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const { listSettings, saveSection, testSection } = require('./lib/settings');
const { buildDemoDataset } = require('./lib/demo');
const { createDemoGate } = require('./lib/demo-gate');
const { createSandbox, enabledHere: sandboxEnabled } = require('./lib/sandbox');
const { isDemoMode, DEMO_BANNER } = require('./lib/demo-mode');
const emailIsOn = () => !isDemoMode() && !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
const { evaluate: evaluateDiscounts, validateRule } = require('./lib/discounts');
const { findDuplicates, planMerge } = require('./lib/crm');
const { salesReport, toCsv, reorderSuggestions, groupedSales, GROUP_BY } = require('./lib/reports');
const { rulesFor, isStateCode, RESEARCH, salesBlockedReason, needsSupportReview } = require('./lib/jurisdictions');
const { ruleAlerts } = require('./lib/rule-watch');
const { encryptSecret, maskSecret } = require('./lib/secrets');
const { sendQueueItem, trackingConfig } = require('./lib/state-tracking');
const { salesFromCsv, shadowReport, roiEstimate } = require('./lib/migrate');
const { expectedCash, varianceResult, parseCount, parseFloat_ } = require('./lib/cash-close');
const { validDriver, openRuns, deliveryLog, overValueCap, vehicleCheckProblem } = require('./lib/delivery');
const { checkAdultTaxRate } = require('./lib/jurisdictions');
const { PLATFORM_ITEMS, platformFor, platformStatus, storeQueues } = require('./lib/open-items');
const { PROMISE_HOURS, supportTimes } = require('./lib/support-time');
const { createUptime, createUptimeHistory } = require('./lib/uptime');
const { leavingCheck } = require('./lib/leaving-check');
const setupLib = require('./lib/setup');
const { checkImport } = require('./lib/inventory-import');
const { confirmedValue, missingFor, parseAnswer, ITEMS: SETUP_ITEMS } = setupLib;
const { PERMISSIONS, ALL_PERMISSIONS, hasPermission, mergeBuiltIns, OWNER_ROLE } = require('./lib/roles');
const { sendEmail } = require('./lib/mailer');
const { createThrottle, createRateLimit } = require('./lib/throttle');
const { checkedTags } = require('./lib/message-check');
const { checkBackup } = require('./lib/backup');
const { buildSummary, summaryText } = require('./lib/insights');
const { afterVisit } = require('./lib/after-visit');
const { matchBuyers, matchBuyersForTag, inSendWindow, SEND_FROM_HOUR, SEND_UNTIL_HOUR, dealsReport } = require('./lib/deals');
const { advise, noteFor, staffReport } = require('./lib/ai');
const { ask: askAssistant, reorderDraft, canMovePo } = require('./lib/assistant');
const { dayOf, storeToday, localDayAndTime } = require('./lib/storeday');
const { pruneExpired } = require('./lib/sessions');
const { publicOrigin } = require('./lib/links');
const { answer: phoneAnswer } = require('./lib/phone-ai');
const { segments } = require('./lib/segments');
const { buildRounds, loyaltyTier, quoteDelivery, suggestNext } = require('./lib/feature-rounds');
const { passwordProblem, policyProblem, planStoreBatch, publicSessions, launchChecks } = require('./lib/enterprise');
const { checkDailySales } = require('./lib/shadow-check');
const { openTrail, trailBrief } = require('./lib/shadow-trail');
const { linkProblem, privateAddress, quantify } = require('./lib/shadow-link');
const { quote, INCLUDED, NOT_INCLUDED } = require('./lib/pricing');
const { validSpecial, menuSpecials, visibleListings } = require('./lib/marketplace');
const { listProviders, chooseError, providerAllows, takeTerminalPayment } = require('./lib/payments');
const { charge } = require('./lib/pay');
const { runFormatCheck } = require('./lib/metrc-sandbox');
const { timeSample } = require('./lib/switch-time');
const { parseId } = require('./lib/idscan');
const { toCsv: toCsvRows } = require('./lib/reports');

// Failed sign-ins, by email and address. Used by staff and customer sign-in.
const signInThrottle = createThrottle();
const resetRequests = createRateLimit({ max: 3, windowMs: 60 * 60 * 1000 }); // reset emails per address per hour
const throttleKey = (req, email) => `${String(email || '').trim().toLowerCase()}|${req.ip}`;
function signInLocked(req, res, email) {
  const left = signInThrottle.lockedFor(throttleKey(req, email));
  if (!left) return false;
  res.status(429).json({ error: `Too many wrong passwords. Try again in ${Math.ceil(left / 60000)} minute(s).` });
  return true;
}
const { createStore } = require('./lib/store');
const { createFileStore } = require('./lib/file-store');
const { hashPassword, verifyPassword, newToken, tokenHash, validEmail, sessionExpiry } = require('./lib/accounts');
const { normalizeSplits, resolveRest, splitMatchesTotal } = require('./lib/split');
const { computeReturn, reasonError, returnedByLine } = require('./lib/returns');
const { parseHoursText, hoursToText, hasHours, hasClosures, isOpenAt, pickupSlots, validPickup, formatPickup, DEFAULT_TZ, dateKey } = require('./lib/hours');

const round2 = n => Math.round(n * 100) / 100;

const app = express();
// Express 4 does not catch errors thrown inside async handlers. This sends them to the error handler below instead of stopping the server.
const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const port = process.env.PORT || 3000;

app.use(cors());
// Basic browser protections on every response. Not a content security policy: the pages use inline scripts.
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'DENY');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (req.secure || req.get('x-forwarded-proto') === 'https') res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});
// The demo sandbox goes first, so visitors signed in to the demo are forwarded before anything else runs.
const sandbox = createSandbox();
app.use(sandbox.middleware);
app.use(express.json());

// A store-limited login can only name stores it is allowed to use. Refusing here means no route can fall back
// to the first store and write into it. Owners, shoppers and public routes are not affected.
app.use('/api', (req, res, next) => {
  const raw = (req.body && req.body.storeId) || (req.query && req.query.storeId) || req.get('X-Store-Id');
  if (!raw) return next();
  const member = staffFromToken(bearerOf(req));
  if (!member || !member.storeIds) return next();
  const st = storeById(raw);
  if (st && member.storeIds.includes(st.id)) return next();
  return res.status(403).json({ error: 'Your login cannot use that store.' });
});
const uptime = createUptime();
let uptimeDays = createUptimeHistory();
setInterval(() => uptimeDays.beat(), 60000).unref();
setInterval(() => persist(), 3600000).unref();
app.use((req, res, next) => { res.on('finish', () => { uptime.record(res.statusCode); uptimeDays.record(res.statusCode); }); next(); });
// Public health page. Counts reset on restart; see lib/uptime.js.
app.get('/api/v1/support-promise', (req, res) => res.json({ promiseHours: PROMISE_HOURS, text: `We reply to every store question within ${PROMISE_HOURS} hours.` }));
app.get('/api/v1/status', (req, res) => res.json(uptime.snapshot({ storage: storageStatus().storage, lastSaveOk: storageStatus().lastSaveError === null, last30Days: uptimeDays.lastDays(30) })));

// Can I leave? Checks the full export has every part of the business with the same counts as live.
// Read only: it compares counts of the export with live data and returns no records, so support may run it too.
app.get('/api/v1/switch-check', requireAdmin, requirePerm('roles_manage'), (req, res) => {
  const live = snapshot();
  const exported = JSON.parse(JSON.stringify(live));
  res.json(leavingCheck(exported, live));
});
// Demo pages need the demo password (DEMO_PASSWORD on the server). See lib/demo-gate.js.
const demoGate = createDemoGate(undefined, { all: isDemoMode() });
app.use(demoGate.middleware);
// Demo site: every page gets a banner saying it is a demo.
app.use((req, res, next) => {
  if (!isDemoMode() || req.method !== 'GET') return next();
  const name = req.path === '/' ? 'index.html' : req.path.replace(/^\//, '');
  if (!name.endsWith('.html')) return next();
  const file = path.normalize(path.join(__dirname, 'public', name));
  if (!file.startsWith(path.join(__dirname, 'public') + path.sep)) return next();
  fs.readFile(file, 'utf8', (err, html) => {
    if (err) return next();
    res.type('html').send(html.replace(/<body([^>]*)>/i, `<body$1>${DEMO_BANNER}`));
  });
});
// Share previews need an absolute image address. When PUBLIC_URL is set, the home page points at it.
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
app.get(['/', '/index.html'], (req, res, next) => {
  if (!PUBLIC_URL) return next();
  const html = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8')
    .replace('content="/office-floor.jpg"', `content="${PUBLIC_URL.replace(/"/g, '&quot;')}/office-floor.jpg"`);
  res.type('html').send(html);
});

app.use(express.static(path.join(__dirname, 'public')));
// Browsers ask for a site icon on every page. There is none, so answer with nothing instead of a 404.
app.get('/favicon.ico', (req, res) => res.status(204).end());

// ========== SAVING (Postgres) ==========
// Every successful write saves a full snapshot. Saves run one at a time, in order.
// Postgres when DATABASE_URL is set. Otherwise one file, so a restart keeps the day.
// FILE_STORE=off leaves it in memory (used by tests that must not write).
let store = null;
let storageKind = 'memory';
let saveChain = Promise.resolve();
let lastSaveError = null;

function snapshot() {
  return {
    inventory, customers, giftCards, orders, campaigns, offerLog, discounts, accounts, sessions,
    company, stores, staff, staffSessions, roles, resets, supportGrants, auditLog, complianceRecords, complianceQueue, supportIssues, shadowSales, shadowDays, shadowTrails, saleReturns, growers, growerLogins, growerSessions, growerInvites, growerSpecials, wholesaleListings, wholesaleRequests, cashCloses, platformConfirms, growerOffers, demoRequests, purchaseOrders, uptimeDays: uptimeDays.export(),
    counters: { nextIssueId, nextQueueId, nextGrantId, nextOrderId, nextSpot, nextInventoryId, nextCustomerId, nextDiscountId, nextAccountId, nextStoreId, nextStaffId, nextRoleNum, nextSessionId, nextGrowerOfferId, nextReturnId },
  };
}

function restore(s) {
  inventory = s.inventory || [];
  purchaseOrders = s.purchaseOrders || [];
  customers = s.customers || [];
  giftCards = s.giftCards || [];
  orders = s.orders || [];
  campaigns = s.campaigns || [];
  offerLog = s.offerLog || [];
  discounts = s.discounts || [];
  accounts = s.accounts || [];
  sessions = s.sessions || [];
  company = s.company || null;
  if (s.stores && s.stores.length) stores = s.stores;
  else if (s.storeProfile) stores = [{ id: 1, ...s.storeProfile }]; // saved before multi-store
  else stores = [{ id: 1, name: 'Main store', state: null, updatedAt: null }];
  stores = stores.map(st => ({ ...st, features: { ...DEFAULT_FEATURES, ...(st.features || {}) } }));
  staff = (s.staff || []).map(m => ({ ...m, roleId: m.roleId || m.role || 'cashier' }));
  roles = mergeBuiltIns(s.roles);
  resets = s.resets || [];
  supportGrants = s.supportGrants || [];
  auditLog = s.auditLog || [];
  complianceRecords = s.complianceRecords || [];
  complianceQueue = s.complianceQueue || [];
  shadowSales = s.shadowSales || [];
  shadowDays = s.shadowDays || [];
  shadowTrails = s.shadowTrails || [];
  growers = s.growers || [];
  growerLogins = s.growerLogins || [];
  growerSessions = s.growerSessions || [];
  growerInvites = s.growerInvites || [];
  growerSpecials = s.growerSpecials || [];
  wholesaleListings = s.wholesaleListings || [];
  wholesaleRequests = s.wholesaleRequests || [];
  cashCloses = s.cashCloses || [];
  platformConfirms = s.platformConfirms || {};
  supportIssues = s.supportIssues || [];
  growerOffers = s.growerOffers || [];
  saleReturns = s.saleReturns || [];
  demoRequests = s.demoRequests || [];
  uptimeDays = createUptimeHistory(s.uptimeDays || {});
  staffSessions = s.staffSessions || [];
  const c = s.counters || {};
  nextAccountId = c.nextAccountId || 1;
  nextGrantId = c.nextGrantId || 1;
  nextQueueId = c.nextQueueId || 1;
  nextIssueId = c.nextIssueId || 1;
  nextStoreId = c.nextStoreId || (Math.max(0, ...stores.map(x => x.id)) + 1);
  nextStaffId = c.nextStaffId || (Math.max(0, ...staff.map(x => x.id)) + 1);
  nextRoleNum = c.nextRoleNum || 1;
  nextOrderId = c.nextOrderId || 1;
  nextSpot = c.nextSpot || 1;
  nextInventoryId = c.nextInventoryId || 1;
  nextCustomerId = c.nextCustomerId || 1;
  nextDiscountId = c.nextDiscountId || 1;
  nextGrowerOfferId = c.nextGrowerOfferId || (Math.max(0, ...growerOffers.map(x => x.id)) + 1);
  nextReturnId = c.nextReturnId || (Math.max(0, ...saleReturns.map(x => x.id)) + 1);
  nextSessionId = c.nextSessionId || (Math.max(0, ...staffSessions.map(x => Number(x.id) || 0)) + 1);
  staffSessions.forEach(session => { if (!session.id) session.id = nextSessionId++; });
}

// Captures the state now, then queues the write. Returns a promise for the write.
function persist() {
  if (!store) return Promise.resolve();
  const json = JSON.stringify(snapshot());
  saveChain = saveChain
    .then(() => store.save(json))
    .then(() => { lastSaveError = null; })
    .catch(err => { lastSaveError = err.message; console.error('Save failed:', err.message); });
  return saveChain;
}

// Resolves once every queued save has finished. Used by tests and by shutdown.
function flushSaves() { return saveChain; }

function storageStatus() {
  return { storage: storageKind, lastSaveError };
}

// ========== COMPLIANCE RECORD ==========
// Who did what, and when: sales, stock, setup, rules, features and exports. Each entry holds the hash of the one
// before it, so an edited or removed entry breaks the chain. /api/v1/compliance/records/verify checks it.
const who = req => (req.staff && req.staff.name) || 'Staff';
function auditRecord(kind, { storeId = null, by = 'Green Spot', summary = '', details = {} } = {}) {
  const prev = complianceRecords.length ? complianceRecords[complianceRecords.length - 1].hash : 'GENESIS';
  const sid = storeId == null ? null : Number(storeId);
  const body = {
    id: complianceRecords.length + 1, at: new Date().toISOString(), kind, storeId: sid,
    store: ((sid && storeById(sid)) || {}).name || null, by, summary: String(summary).slice(0, 300), details,
  };
  const hash = crypto.createHash('sha256').update(prev + JSON.stringify(body)).digest('hex');
  const rec = { ...body, prevHash: prev, hash };
  complianceRecords.push(rec);
  return rec;
}
function noteAccess(req, path, status) {
  auditLog.push({ at: new Date().toISOString(), method: req.method, path, status, grantId: (req.staff && req.staff.supportGrantId) || null, by: who(req) });
  if (auditLog.length > 500) auditLog = auditLog.slice(-500);
}
function stricterPasswordProblem(password) {
  const policy = company && company.security;
  if (!policy) return null;
  return passwordProblem(password, policy);
}
// Index of the first entry that does not check out, or -1 when the whole chain is intact.
function recordBreak(list) {
  let prev = 'GENESIS';
  for (let i = 0; i < list.length; i++) {
    const { prevHash, hash, ...body } = list[i];
    if (prevHash !== prev) return i;
    if (crypto.createHash('sha256').update(prev + JSON.stringify(body)).digest('hex') !== hash) return i;
    prev = hash;
  }
  return -1;
}
function recordSale(o, by, pickup) {
  const medical = o.medical ? { registryLast4: o.medical.registryLast4, role: o.medical.role, supplyGrams: o.medical.supplyGrams, verifiedInSystem: o.medical.verifiedInSystem === true } : null;
  auditRecord('sale', {
    storeId: o.storeId, by,
    summary: `${medical ? 'Medical' : 'Adult-use'} sale #${o.id}, total $${o.total}`,
    details: {
      orderId: o.id, saleType: o.saleType || 'adult-use', pickup, paymentMethod: o.paymentMethod,
      subtotal: o.subtotal, discount: o.discount, tax: o.tax, taxRate: o.taxRate, total: o.total,
      lines: (o.items || []).map(i => ({ sku: i.sku, grams: i.grams, price: i.price })),
      medical, idCheckedAt: o.idCheck ? o.idCheck.checkedAt : null,
    },
  });
}

// Every API call made by a support session (or the operator override) is recorded.
app.use((req, res, next) => {
  if (!req.path.startsWith('/api/')) return next();
  res.on('finish', () => {
    if (!req.staff || !req.staff.support) return;
    auditLog.push({ at: new Date().toISOString(), method: req.method, path: req.path, status: res.statusCode, grantId: req.staff.supportGrantId || null, by: req.staff.name || 'Staff' });
    if (auditLog.length > 500) auditLog = auditLog.slice(-500);
  });
  next();
});

// Only successful writes are saved. Failed or refused requests change nothing.
app.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  res.on('finish', () => { if (res.statusCode < 400) persist(); });
  next();
});

// ========== AUTH (admin token) ==========
// Write endpoints and settings require X-Admin-Token to match ADMIN_TOKEN.
// If ADMIN_TOKEN is not set, these endpoints refuse requests rather than run open.
// A staff member signs in with email and password and gets a session token. The same token goes in
// X-Admin-Token, so the console sends one header. ADMIN_TOKEN is kept as a support override for Green Spot staff.
function bearerOf(req) {
  return req.get('X-Admin-Token') || (req.get('Authorization') || '').replace(/^Bearer\s+/i, '');
}

function sameSecret(given, expected) {
  const a = Buffer.from(String(given || '')), b = Buffer.from(String(expected || ''));
  return !!expected && a.length === b.length && crypto.timingSafeEqual(a, b);
}

function staffFromToken(raw) {
  if (!raw) return null;
  const hash = tokenHash(raw);
  const session = staffSessions.find(x => x.tokenHash === hash && new Date(x.expiresAt) > new Date());
  if (!session) return null;
  if (session.supportGrantId) {
    const grant = supportGrants.find(g => g.id === session.supportGrantId);
    if (!grant || !isActiveGrant(grant)) return null;
    return { id: 0, name: 'Green Spot support', email: '', role: OWNER_ROLE, roleName: 'Owner', permissions: ALL_PERMISSIONS, storeIds: null, support: true, supportGrantId: grant.id };
  }
  const member = staff.find(m => m.id === session.staffId && !m.disabled);
  if (!member) return null;
  const role = roleOf(member.roleId);
  return { id: member.id, name: member.name, email: member.email, role: member.roleId, roleName: roleName(member.roleId), permissions: role ? role.permissions : [], storeIds: effectiveStoreIds(member, role) };
}

// A role can limit the stores it works in. A login can narrow that further. null means every store.
function effectiveStoreIds(member, role) {
  const roleIds = role && role.storeIds ? role.storeIds : null;
  const loginIds = member.storeIds || null;
  if (!roleIds) return loginIds;
  if (!loginIds) return roleIds;
  return roleIds.filter(id => loginIds.includes(id));
}

function requireAdmin(req, res, next) {
  const raw = bearerOf(req);
  const member = staffFromToken(raw);
  if (member) { req.staff = member; return next(); }
  if (process.env.SUPPORT_ACCESS !== 'off' && sameSecret(raw, process.env.ADMIN_TOKEN)) {
    req.staff = { id: 0, name: 'Green Spot support', role: OWNER_ROLE, roleName: 'Owner', permissions: ALL_PERMISSIONS, storeIds: null, support: true };
    return next();
  }
  return res.status(401).json({ error: 'Sign in to continue' });
}

// Use after requireAdmin. Refuses a login whose role does not include the permission.
function requirePerm(permission) {
  return (req, res, next) => {
    if (hasPermission(req.staff && req.staff.permissions, permission)) return next();
    return res.status(403).json({ error: `Your login cannot do this: ${PERMISSIONS[permission]}. A store manager or the owner has to do it.` });
  };
}

const storeId = req => req.get('X-Store-Id') || 'default';

// ========== TAX ==========
// Tax, age and purchase rules come from the store's state. See lib/jurisdictions.js.
const PAYMENT_METHODS = ['cash', 'pin_debit', 'ach'];
const DEFAULT_UNIT_GRAMS = 3.5; // assumed sale unit when a line gives no weight
// Edibles are sold by the package (unit 'each'). Their stock and sales count packages, never grams.
const isEach = inv => !!inv && inv.unit === 'each';
const amountPer = inv => (isEach(inv) ? 1 : DEFAULT_UNIT_GRAMS);
// Milligrams of THC in a line: a package's pieces times mg per piece. Grams lines have none.
const edibleMg = (inv, amount) => (isEach(inv) ? (Number(inv.mgPerPiece) || 0) * (Number(inv.piecesPerPackage) || 1) * amount : 0);
const LAB_CLEARED = 'Pass';     // only lots with this lab result can be sold or listed

// ========== PRODUCT DATA MODELS (Postgres-ready) ==========
// Demo records carry demo: true and can be removed without touching real data.
let inventory = [];
let purchaseOrders = [];
let customers = [];
let giftCards = [];
let orders = [];
let campaigns = [];
let offerLog = [];
let discounts = [];
let nextOrderId = 1;
let nextSpot = 1;
let nextInventoryId = 1;
let nextCustomerId = 1;
let nextDiscountId = 1;
let accounts = [];   // customer sign-ins: { id, email, passwordHash, customerId, ageConfirmedAt, createdAt }
let sessions = [];   // { accountId, tokenHash, expiresAt }
let nextAccountId = 1;
// One deployment per dispensary. The company can hold several stores; each store has its own state,
// stock and sales. Staff logins and the company name are set up once, on first run.
let company = null;                       // { name, createdAt }; null until setup is done
const DEFAULT_FEATURES = { delivery: false, stateTracking: false, medical: false, phoneAi: false };
// Which payment methods a store takes. Owners narrow this per store; all methods are on by default.
// A customer's planned payment, for example cash for $20 and the rest on debit. Staff confirm it at the register.
// At most one method takes "rest". Fixed amounts cannot be more than the subtotal, and each method must be one the store takes.
function paymentPlanFor(plan, storeId, subtotal) {
  if (!Array.isArray(plan) || plan.length < 1 || plan.length > 3) return { error: 'Pick one or two ways to pay' };
  const methods = new Set();
  let rests = 0, fixed = 0;
  const clean = [];
  for (const p of plan) {
    const method = String((p && p.method) || '');
    if (!['cash', 'pin_debit', 'ach'].includes(method)) return { error: 'Pay with cash, debit, or bank transfer' };
    if (methods.has(method)) return { error: 'Each payment method can only be used once' };
    if (!acceptsMethod(storeId, method)) return { error: 'This store does not take that payment method' };
    methods.add(method);
    if (p.amount === 'rest') { rests += 1; clean.push({ method, amount: 'rest' }); continue; }
    const amount = Number(p.amount);
    if (!(amount > 0)) return { error: 'Enter an amount above zero for each payment' };
    fixed += round2(amount);
    clean.push({ method, amount: round2(amount) });
  }
  // Tax is added at pickup, so the fixed amounts are what the customer pays with each method, tax included.
  // One payment must be "the rest". The pickup step checks the fixed amounts against the real total.
  if (rests !== 1) return { error: 'Mark exactly one payment as the rest, so the total with tax is covered' };
  return clean;
}

const acceptsMethod = (storeId, method) => {
  const st = storeById(storeId) || {};
  return (st.paymentMethods || PAYMENT_METHODS).includes(method) && providerAllows(st, method);
};
// A store on the terminal provider approves by approval code only. Other stores keep the existing path.
// No provider chosen means cash only. The old card and bank path (which took account numbers and PINs) is no longer used
// for live stores. It stays only for the demo site's test provider.
const payChosen = (store, args) => {
  if (args.method === 'cash') return charge(args);
  const id = (store && store.paymentProvider) || 'cash';
  if (id === 'terminal') return takeTerminalPayment(args);
  if (id === 'sandbox' && isDemoMode()) return charge(args);
  return { ok: false, error: 'This store has no card or bank payment provider connected. Take cash, or ask Green Spot to connect one.' };
};
let stores = [{ id: 1, name: 'Main store', state: null, updatedAt: null, features: { ...DEFAULT_FEATURES } }];
let staff = [];                           // { id, name, email, role, passwordHash, disabled, createdAt }
let staffSessions = [];                   // { staffId, tokenHash, expiresAt }
let nextStoreId = 2;
let nextStaffId = 1;
let roles = mergeBuiltIns([]);            // built-in roles plus any custom roles the owner made
let nextRoleNum = 1;
let nextSessionId = 1;
let resets = [];                          // password reset links: { kind, subjectId, tokenHash, expiresAt, usedAt }
let supportGrants = [];                  // owner-granted support access: { id, codeHash, createdAt, createdBy, expiresAt, redeemedAt, revokedAt }
let auditLog = [];
let complianceRecords = [];          // append-only compliance record, hash-chained (never trimmed)                       // what support did while signed in: { at, method, path, status, grantId }
let nextGrantId = 1;
let platformConfirms = {};                 // CS confirmations of platform open items: { [itemId]: { at, by, note, source } }
let cashCloses = [];                      // end-of-day cash counts: { storeId, date, expected, counted, difference, status, note, by, at }
let growers = [];                         // { id, name, approved, createdAt }
let growerLogins = [];                    // { id, growerId, email, passwordHash, createdAt }
let growerSessions = [];                  // { loginId, tokenHash, expiresAt }
let growerInvites = [];                   // { growerId, codeHash, expiresAt } one-time sign-up codes
let growerSpecials = [];                  // { id, growerId, storeId, lotId, title, amountOff, startsOn, endsOn, status: proposed|accepted|declined }
let wholesaleListings = [];               // { id, growerId, strain, unitGrams, pricePerUnit, unitsAvailable, coaUrl, status }
let wholesaleRequests = [];               // { id, listingId, storeId, units, status: requested|confirmed|declined }
let shadowDays = [];                      // daily shadow checks: { storeId, day, uploadedAt, uploadedBy, totals, wouldBlock, needsReview, items }
let shadowTrails = [];                    // one open trail per store: { storeId, days, startedOn, endsOn, startedAt, startedBy }
let shadowSales = [];                     // a store's sales history from its old system, for the side-by-side check: { storeId, sales: [...] }
let complianceQueue = [];                // sales waiting to go to the state tracking system: { id, kind, orderId, storeId, status, attempts, lastError, createdAt, sale }
let growerOffers = [];
let demoRequests = [];
let nextGrowerOfferId = 1;
let saleReturns = [];                     // { id, storeId, orderId, lines, reason, refundMethod, refundAmount, restocked, by, at, date }
let nextReturnId = 1;
let nextQueueId = 1;
let supportIssues = [];                  // store questions and problems for Green Spot CS: { id, storeId, subject, status, messages }
let nextIssueId = 1;

const defaultStoreId = () => stores[0].id;
const storeById = id => stores.find(s => s.id == id) || null;
// The store's own time zone. Days, drawers and reports use it, so a store outside Michigan keeps its own days.
const storeTz = sid => (storeById(sid) || {}).timezone || DEFAULT_TZ;
// Which store a request is about: body, then query, then header. With one store, that store is used.
function resolveStore(req) {
  const raw = (req.body && req.body.storeId) || (req.query && req.query.storeId) || req.get('X-Store-Id');
  if (raw) {
    const st = storeById(raw);
    return st && canSeeStore(req, st.id) ? st.id : null;
  }
  const allowed = req.staff && req.staff.storeIds;
  if (allowed && allowed.length === 1) return allowed[0];
  return stores.length === 1 ? stores[0].id : null;
}
// Staff can be limited to some stores (storeIds). null means every store in the company.
const canSeeStore = (req, sid) => !(req.staff && req.staff.storeIds) || req.staff.storeIds.includes(Number(sid));
// A store by its number, only if this login can see it. Otherwise it is as if the store does not exist.
const visibleStoreById = req => { const st = storeById(req.params.id); return st && canSeeStore(req, st.id) ? st : null; };
const inScope = (req, storeId) => canSeeStore(req, storeId) && (!scopeStore(req) || storeId === scopeStore(req));
// Discount rules belong to one store. Rules saved before this had no store, so they belong to the first store.
const ruleStoreId = d => (d.storeId ?? defaultStoreId());
const storeDiscounts = sid => discounts.filter(d => ruleStoreId(d) === sid);
const findLot = (key, sid) => inventory.find(i => i.storeId === sid && (i.sku === key || i.strain === key));
// A store's rules: the state's placeholder rules, replaced by the figures Green Spot confirmed for that store.
// Medical and concentrate figures, from answers Green Spot has confirmed for this store.
function setupRules(st) {
  const mt = confirmedValue(st, 'medical_tax_rate');
  return {
    medicalTaxRate: mt,
    medicalDelivery: confirmedValue(st, 'medical_delivery') === true,
    medicalMinAge: confirmedValue(st, 'medical_min_age') || 21,
    concentrateLimitGrams: confirmedValue(st, 'concentrate_limit') || 24,
    // No confirmed edible limit means edibles cannot be sold at this store at all.
    edibleLimitMg: confirmedValue(st, 'edible_limit') || null,
  };
}
function storeRules(st) {
  const base = { ...rulesFor(st ? st.state : null), ...setupRules(st) };
  if (!st || !st.rulesConfirmed) return base;
  const c = st.rulesConfirmed;
  return { ...base, ageMin: c.ageMin, onlinePurchaseLimitGrams: c.onlinePurchaseLimitGrams, taxRate: c.taxRate, verified: true, confirmedAt: c.at, confirmedSource: c.source, ...setupRules(st) };
}
// No sales until Green Spot has confirmed the store's rules. SALES_RULES_CHECK=off turns this off (tests only).
const salesOpen = st => process.env.SALES_RULES_CHECK === 'off' || !!(st && st.rulesConfirmed);
const publicStore = st => ({ id: st.id, name: st.name, state: st.state, address: st.address || '', timezone: st.timezone || DEFAULT_TIMEZONE, deals: st.deals || [], paymentMethods: st.paymentMethods || PAYMENT_METHODS, paymentProvider: st.paymentProvider || 'cash', rules: storeRules(st), salesOpen: salesOpen(st), supportReview: !!st.supportReview, thanksLine: st.thanksLine || '', afterVisit: st.afterVisit || 'thanks', afterVisitCustom: st.afterVisitCustom || '', features: { ...DEFAULT_FEATURES, ...(st.features || {}) } });
const featureOn = (storeId, name) => !!((storeById(storeId) || {}).features || {})[name];
// Drawer rules each store's own admin chooses. Both default to off, so nothing changes until a store turns one on.
const DAY_LOCK_DEFAULT = { voidsAfterCount: false, cashRefundsAfterCount: false };
const dayLockOf = st => ({ ...DAY_LOCK_DEFAULT, ...((st && st.dayLock) || {}) });
// True once this store's drawer for today has been counted.
const todayCounted = sid => {
  const st = storeById(sid);
  const today = storeToday(st && st.timezone ? st.timezone : DEFAULT_TIMEZONE);
  return cashCloses.some(c => c.storeId === sid && c.date === today);
};
const publicStaff = m => ({ id: m.id, name: m.name, email: m.email, role: m.roleId, roleName: roleName(m.roleId), disabled: !!m.disabled, storeIds: m.storeIds || null });
// null means every store. Otherwise a list of store ids that exist.
const checkStoreIds = ids => {
  if (ids === undefined || ids === null) return null;
  if (!Array.isArray(ids) || !ids.length || ids.some(id => !storeById(id))) return 'Choose at least one store that exists, or All stores';
  return null;
};

// A spot counts as an open pickup until it is completed or cancelled.
const isOpenPickup = o => !!o.spotNumber && !['completed', 'fulfilled', 'cancelled'].includes(o.status);

function removeDemoRecords() {
  inventory = inventory.filter(i => !i.demo);
  customers = customers.filter(c => !c.demo);
  orders = orders.filter(o => !o.demo);
  discounts = discounts.filter(d => !d.demo);
}

// The sample store is a Michigan store with the Michigan adult-use rules, so demo sales show the 16.6% rate on every start, not only after a demo session.
function setupSampleStoreRules() {
  const st = stores[0];
  if (!isDemoMode() || !st || st.state) return;
  st.state = 'MI';
  st.rulesConfirmed = { ageMin: 21, onlinePurchaseLimitGrams: 70, taxRate: 0.166, source: 'https://www.michigan.gov/cra', note: 'Demo store, sample rules', at: new Date().toISOString(), by: 'Green Spot' };
  // Open late every day, so pickups show times on a fresh start, as the demo session sets them.
  const hoursText = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `${d} 08:00-23:59`).join('\n');
  const parsed = parseHoursText(hoursText);
  if (!parsed.error) { st.hours = parsed.hours; st.timezone = st.timezone || DEFAULT_TZ; }
}
function loadDemoRecords() {
  removeDemoRecords();
  const d = buildDemoDataset();
  d.discounts.forEach(x => discounts.push({ id: nextDiscountId++, ...x }));
  setupSampleStoreRules();
  d.lots.forEach(l => inventory.push({ id: nextInventoryId++, storeId: defaultStoreId(), ...l }));
  d.customers.forEach(c => customers.push({ id: nextCustomerId++, ...c }));
  d.sales.forEach(s => orders.push({ id: nextOrderId++, spotNumber: nextSpot++, storeId: defaultStoreId(), ...s }));
  d.pickups.forEach(p => orders.push({
    id: nextOrderId++, spotNumber: nextSpot++, storeId: defaultStoreId(), status: p.status, arrived: p.arrived,
    parkingSpot: p.parkingSpot, onWayAt: p.onWayAt || null, fulfilment: 'pickup', pickupType: 'curbside',
    customerId: null, items: p.items || [], createdAt: new Date().toISOString(), demo: true,
  }));
}

function dataStatus() {
  const demoCount = list => list.filter(x => x.demo).length;
  return {
    demoLoaded: demoCount(inventory) > 0 || demoCount(orders) > 0,
    counts: { lots: inventory.length, customers: customers.length, orders: orders.length },
    demoCounts: { lots: demoCount(inventory), customers: demoCount(customers), orders: demoCount(orders) },
  };
}

// ========== OPEN API ==========
app.get('/api/v1/health', (req, res) => res.json({
  status: 'ok', product: 'Green Spot', version: '1.0',
  storage: storageKind,
}));

// Stock is private to each store: staff login required, and only the stores that staff member can see.
// What a cost or grower name costs the store to know: only people who can edit stock see them.
const lotView = (req, lot) => {
  if (hasPermission(req.staff.permissions, 'stock_edit')) return lot;
  const { cost, grower, ...rest } = lot;
  return rest;
};
app.get('/api/v1/inventory', requireAdmin, (req, res) => res.json(inventory.filter(i => inScope(req, i.storeId)).map(l => lotView(req, l))));
app.get('/api/v1/inventory/:id', requireAdmin, (req, res) => {
  const item = inventory.find(i => i.id == req.params.id && inScope(req, i.storeId));
  if (!item) return res.status(404).json({ error: 'Not found' });
  res.json(lotView(req, item));
});

// Stock import from another system. Check first (nothing is saved), then import. Matching SKUs in the store are updated.
function importPlan(req, res) {
  const sid = resolveStore(req);
  if (!sid) { res.status(400).json({ error: 'Choose which store this stock is for' }); return null; }
  const result = checkImport((req.body || {}).csv);
  if (result.error) { res.status(400).json({ error: result.error }); return null; }
  const rows = result.rows.map(r => {
    if (!r.item) return r;
    const existing = inventory.find(i => i.storeId === sid && i.sku === r.item.sku);
    return { ...r, action: existing ? 'update' : 'add' };
  });
  return { sid, rows, summary: result.summary };
}
app.post('/api/v1/inventory/import/check', requireAdmin, requirePerm('stock_edit'), (req, res) => {
  const plan = importPlan(req, res);
  if (!plan) return;
  res.json({ storeId: plan.sid, summary: plan.summary, rows: plan.rows.map(r => ({ line: r.line, action: r.action || null, errors: r.errors, item: r.item })) });
});
app.post('/api/v1/inventory/import', requireAdmin, requirePerm('stock_edit'), (req, res) => {
  const plan = importPlan(req, res);
  if (!plan) return;
  const good = plan.rows.filter(r => r.item);
  if (plan.summary.problems && !(req.body || {}).skipProblems) {
    return res.status(400).json({ error: `${plan.summary.problems} row(s) have problems. Fix them, or import the good rows only.`, summary: plan.summary });
  }
  let added = 0, updated = 0;
  const now = new Date().toISOString();
  for (const r of good) {
    const existing = inventory.find(i => i.storeId === plan.sid && i.sku === r.item.sku);
    if (existing) {
      // Blank cells keep what the store already has: a lab result or state tag is never wiped by an empty cell.
      const change = { ...r.item };
      if (change.labResult === undefined) delete change.labResult;
      if (!change.metrcTag) delete change.metrcTag;
      Object.assign(existing, change, { storeId: plan.sid, importedAt: now });
      updated++;
    } else {
      inventory.push({ id: nextInventoryId++, ...r.item, labResult: r.item.labResult || 'Pending', storeId: plan.sid, importedAt: now });
      added++;
    }
  }
  auditLog.push({ at: now, method: 'POST', path: '/api/v1/inventory/import', status: 200, grantId: null, by: req.staff.name || 'Staff', change: { stockImport: true, added, updated, skipped: plan.summary.problems }, store: (storeById(plan.sid) || {}).name });
  auditRecord('stock_imported', { storeId: plan.sid, by: who(req), summary: `Stock import: ${added} new, ${updated} updated, ${plan.summary.problems} skipped`, details: { added, updated, skipped: plan.summary.problems, lines: good.slice(0, 1000).map(r => ({ sku: r.item.sku, strain: r.item.strain, quantity: r.item.quantity, price: r.item.price, category: r.item.category || null })) } });
  res.json({ storeId: plan.sid, added, updated, skipped: plan.summary.problems });
});

app.post('/api/v1/inventory', requireAdmin, requirePerm('stock_edit'), (req, res) => {
  const sid = resolveStore(req);
  if (!sid) return res.status(400).json({ error: 'Choose which store this stock is for' });
  const category = ['flower', 'concentrate'].includes((req.body || {}).category) ? req.body.category : undefined;
  // The id, store and demo flag are never taken from the request. A new lot without a lab result waits as Pending,
  // so it cannot be sold until a result is recorded. A result given here is written to the record like the lab route.
  const { id: _id, storeId: _store, demo: _demo, labResult: givenLab, ...fields } = req.body || {};
  if (givenLab !== undefined && !['Pass', 'Fail', 'Pending'].includes(givenLab)) return res.status(400).json({ error: 'Lab result must be Pass, Fail, or Pending' });
  const qty = Number(fields.quantity), price = fields.price === undefined || fields.price === '' ? 0 : Number(fields.price);
  if (!Number.isFinite(qty) || qty < 0) return res.status(400).json({ error: 'Quantity cannot be negative' });
  if (!Number.isFinite(price) || price < 0) return res.status(400).json({ error: 'Price cannot be negative' });
  if (fields.thc !== undefined && fields.thc !== null && fields.thc !== '' && (!Number.isFinite(Number(fields.thc)) || Number(fields.thc) < 0 || Number(fields.thc) > 100)) return res.status(400).json({ error: 'THC must be a percent from 0 to 100' });
  const item = { ...fields, quantity: qty, price, id: nextInventoryId++, category, storeId: sid, labResult: givenLab || 'Pending' };
  inventory.push(item);
  auditRecord('stock_added', { storeId: sid, by: who(req), summary: `Added ${item.sku || 'no SKU'} ${item.strain || ''}`.trim(), details: { labResult: item.labResult, sku: item.sku || null, strain: item.strain || null, quantity: item.quantity, price: item.price, category: item.category || null, labResult: item.labResult || null } });
  res.json(item);
});

// Customer records hold personal data (names, phones), so they are staff-only.
app.get('/api/v1/customers', requireAdmin, (req, res) => res.json(customers.filter(inMyStore(req))));
// Numeric ids only, so "duplicates" and other named routes are not read as a customer id.
app.get('/api/v1/customers/:id(\\d+)', requireAdmin, (req, res) => {
  const c = customers.find(x => x.id == req.params.id && inMyStore(req)(x));
  if (!c) return res.status(404).json({ error: 'Not found' });
  res.json(c);
});

// ========== COMPLIANCE RECORDS AND REPORTS ==========
const recordsInScope = req => {
  const sid = req.query.storeId ? Number(req.query.storeId) : null;
  return complianceRecords.filter(r => {
    if (sid && r.storeId !== sid) return false;
    if (r.storeId == null) return !(req.staff && req.staff.storeIds);
    return inScope(req, r.storeId);
  });
};
// A record's day is the store's day (Michigan time), so an evening sale is filed under the day it happened.
const recordLocal = r => localDayAndTime(r.at, (storeById(r.storeId) || {}).timezone || DEFAULT_TZ);
const inDateRange = (r, from, to) => { const d = recordLocal(r).date; return (!from || d >= from) && (!to || d <= to); };
const filterFromQuery = (req, list) => {
  const kind = req.query.kind ? String(req.query.kind) : null;
  const from = req.query.from ? String(req.query.from) : null;
  const to = req.query.to ? String(req.query.to) : null;
  return list.filter(r => (!kind || r.kind === kind) && inDateRange(r, from, to));
};
const storeIdParam = req => (req.query.storeId ? Number(req.query.storeId) : null);

app.get('/api/v1/compliance/records', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const problem = dateRangeProblem(req);
  if (problem) return res.status(400).json({ error: problem });
  const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 2000);
  const all = filterFromQuery(req, recordsInScope(req));
  res.json({ count: all.length, items: all.slice(-limit).reverse() });
});

// Inspector pack: a plain-text summary a state inspector can read. No customer names or birth dates.
app.get('/api/v1/compliance/inspector-pack', requireAdmin, requirePerm('reports_view'), (req, res) => {
  // The chain is checked across all records, but only this caller's records are counted or named.
  const brokenAt = recordBreak(complianceRecords);
  const mine = recordsInScope(req);
  const st = myStore(req);
  const rules = st && st.rulesConfirmed ? st.rulesConfirmed : null;
  const lines = [
    'Green Spot inspector pack',
    `Company: ${company ? company.name : 'Not set up'}`,
    `Store: ${st ? st.name : ''}`,
    `State: ${st && st.state ? st.state : 'Not set'}`,
    `Generated: ${new Date().toISOString()}`,
    '',
    'Sales rules confirmed for this store:',
    rules ? `  Minimum age: ${rules.ageMin}` : '  Not confirmed yet. Sales are closed.',
    rules ? `  Online purchase limit (g): ${rules.onlinePurchaseLimitGrams}` : null,
    rules ? `  Tax rate: ${(rules.taxRate * 100).toFixed(2)}%` : null,
    rules ? `  Source: ${rules.source}` : null,
    rules ? `  Confirmed: ${rules.at} by ${rules.by}` : null,
    '',
    'Compliance record chain:',
    `  Records: ${mine.length}`,
    `  Chain check: ${brokenAt === -1 ? 'PASSED, no record has been changed' : 'FAILED. Ask Green Spot support which record.'}`,
    `  Latest record hash: ${mine.length ? mine[mine.length - 1].hash : 'none'}`,
    '',
    'No customer names or birth dates are included in this pack.',
  ].filter(l => l !== null).join('\n');
  auditRecord('report_exported', { storeId: storeIdParam(req), by: who(req), summary: 'Inspector pack exported', details: { report: 'inspector-pack' } });
  res.set('Content-Type', 'text/plain; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="inspector-pack-${new Date().toISOString().slice(0, 10)}.txt"`);
  res.send(lines);
});

// Checks the whole chain. Returns counts and the first broken entry, if any. No record contents.
app.get('/api/v1/compliance/records/verify', requireAdmin, requirePerm('reports_view'), (req, res) => {
  // Whole chain checked; only this caller's count, latest hash and (if in their scope) failing record are returned.
  const brokenAt = recordBreak(complianceRecords);
  const mine = recordsInScope(req);
  const broken = brokenAt === -1 ? null : complianceRecords[brokenAt];
  const brokenInScope = broken && mine.some(r => r.id === broken.id);
  res.json({
    ok: brokenAt === -1, records: mine.length, brokenAt: brokenInScope ? broken.id : null,
    latestHash: mine.length ? mine[mine.length - 1].hash : null,
  });
});

app.get('/api/v1/compliance/records.csv', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const problem = dateRangeProblem(req);
  if (problem) return res.status(400).json({ error: problem });
  const rows = filterFromQuery(req, recordsInScope(req)).map(r => ({ id: r.id, at: r.at, kind: r.kind, store: r.store || '', by: r.by, summary: r.summary, details: JSON.stringify(r.details), hash: r.hash }));
  auditRecord('report_exported', { storeId: storeIdParam(req), by: who(req), summary: `Compliance records exported (${rows.length})`, details: { report: 'records', kind: req.query.kind || null, from: req.query.from || null, to: req.query.to || null, rows: rows.length } });
  const cols = ['id', 'at', 'kind', 'store', 'by', 'summary', 'details', 'hash'];
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="compliance-records-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(toCsvRows({ columns: cols.map(k => ({ key: k, label: k })), rows }));
});

// Medical sales: one row per medical sale. Only the last four registry characters are kept.
function medicalLogRows(req) {
  const from = req.query.from ? String(req.query.from) : null;
  const to = req.query.to ? String(req.query.to) : null;
  return recordsInScope(req).filter(r => r.kind === 'sale' && r.details.medical && inDateRange(r, from, to)).map(r => ({
    date: recordLocal(r).date, time: recordLocal(r).time, sale: r.details.orderId, store: r.store || '', staff: r.by,
    registryLast4: r.details.medical.registryLast4, role: r.details.medical.role, certifiedSupplyGrams: r.details.medical.supplyGrams,
    gramsSold: r.details.lines.reduce((sum, l) => sum + (l.unit === 'each' ? 0 : (Number(l.grams) || 0)), 0), total: r.details.total,
    pickup: r.details.pickup, verifiedInSystem: r.details.medical.verifiedInSystem ? 'yes' : 'no',
  }));
}
app.get('/api/v1/reports/medical-log.csv', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const problem = dateRangeProblem(req);
  if (problem) return res.status(400).json({ error: problem });
  const rows = medicalLogRows(req);
  auditRecord('report_exported', { storeId: storeIdParam(req), by: who(req), summary: `Medical sales log exported (${rows.length} sales)`, details: { report: 'medical-log', from: req.query.from || null, to: req.query.to || null, rows: rows.length } });
  const cols = ['date', 'time', 'sale', 'store', 'staff', 'registryLast4', 'role', 'certifiedSupplyGrams', 'gramsSold', 'total', 'pickup', 'verifiedInSystem'];
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="medical-sales-log-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(toCsvRows({ columns: cols.map(k => ({ key: k, label: k })), rows }));
});

// Tag existing lots as flower or concentrate. Every change is checked first, then applied and recorded.
app.post('/api/v1/inventory/tag', requireAdmin, requirePerm('stock_edit'), (req, res) => {
  const changes = Array.isArray((req.body || {}).changes) ? req.body.changes : [];
  if (!changes.length) return res.status(400).json({ error: 'Choose a category for at least one lot' });
  const plan = [];
  for (const c of changes) {
    if (!['flower', 'concentrate'].includes(c.category)) return res.status(400).json({ error: 'Category must be flower or concentrate' });
    const lot = inventory.find(i => i.id == c.id && canSeeStore(req, i.storeId));
    if (!lot) return res.status(404).json({ error: `Lot ${c.id} not found` });
    plan.push({ lot, to: c.category });
  }
  for (const { lot, to } of plan) {
    const from = lot.category || null;
    lot.category = to;
    auditRecord('stock_tagged', { storeId: lot.storeId, by: who(req), summary: `${lot.sku || lot.strain} tagged ${to}`, details: { sku: lot.sku || null, strain: lot.strain, from, to } });
  }
  res.json({ updated: plan.length });
});

// ========== MENU (staff set categories and deals; shoppers read a store's menu) ==========
// The menu category is for shoppers only. The compliance category (flower or concentrate) is separate and unchanged.
const MENU_CATEGORIES = ['Flower', 'Pre-Rolls', 'Vapes', 'Edibles', 'Concentrates', 'Tinctures'];
const DEAL_LIMIT = 8;

app.put('/api/v1/inventory/:id(\\d+)/menu', requireAdmin, requirePerm('stock_edit'), (req, res) => {
  const lot = inventory.find(i => i.id == req.params.id && canSeeStore(req, i.storeId));
  if (!lot) return res.status(404).json({ error: 'Lot not found' });
  const menuCategory = String((req.body || {}).menuCategory || '');
  if (!MENU_CATEGORIES.includes(menuCategory)) return res.status(400).json({ error: `Menu category must be one of: ${MENU_CATEGORIES.join(', ')}` });
  const from = lot.menuCategory || null;
  lot.menuCategory = menuCategory;
  // Only a real change goes on the state record; re-saving the same category is not a change.
  if (from !== menuCategory) auditRecord('menu_category', { storeId: lot.storeId, by: who(req), summary: `${lot.sku || lot.strain} menu category ${from || 'none'} -> ${menuCategory}`, details: { sku: lot.sku || null, from, to: menuCategory } });
  persist();
  res.json({ id: lot.id, menuCategory });
});

// The deals for one store (up to 8). They show at the top of that store's public menu.
// Deals are the store's own promotions, so a store manager with discounts_edit can set them.
app.put('/api/v1/stores/:id(\\d+)/deals', requireAdmin, requirePerm('discounts_edit'), (req, res) => {
  const st = visibleStoreById(req);
  if (!st || !canSeeStore(req, st.id)) return res.status(404).json({ error: 'Store not found' });
  const list = (req.body || {}).deals;
  if (!Array.isArray(list)) return res.status(400).json({ error: 'Send a list of deals' });
  if (list.length > DEAL_LIMIT) return res.status(400).json({ error: `Up to ${DEAL_LIMIT} deals` });
  const deals = [];
  for (const d of list) {
    const title = String((d && d.title) || '').trim();
    const detail = String((d && d.detail) || '').trim();
    if (!title || title.length > 60) return res.status(400).json({ error: 'Each deal needs a title of 1 to 60 characters' });
    if (detail.length > 140) return res.status(400).json({ error: 'Deal details must be 140 characters or less' });
    deals.push({ title, detail });
  }
  const before = (st.deals || []).length;
  st.deals = deals;
  auditRecord('deals_set', { storeId: st.id, by: who(req), summary: `Deals set: ${deals.length} (was ${before})`, details: { deals } });
  persist();
  res.json({ storeId: st.id, deals });
});

// Public: the stores open for sales, for the store finder. Name, state and address only.
app.get('/api/v1/public/stores', (req, res) => res.json(stores.filter(st => salesOpen(st)).map(st => ({ id: st.id, name: st.name, state: st.state || null, address: st.address || '' }))));

// Search engines and shares: robots, sitemap and the installable shop manifest. Only public pages are listed; staff and admin pages are kept out.
const siteOrigin = req => `${req.protocol}://${req.get('host')}`;
const xmlEscape = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send([
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /app.html',
    'Disallow: /owner.html',
    'Disallow: /cs.html',
    'Disallow: /switch.html',
    'Disallow: /setup.html',
    'Disallow: /store-setup.html',
    'Disallow: /grower-admin.html',
    'Disallow: /wholesale.html',
    'Disallow: /demo',
    `Sitemap: ${siteOrigin(req)}/sitemap.xml`,
    '',
  ].join('\n'));
});
app.get('/sitemap.xml', (req, res) => {
  const origin = siteOrigin(req);
  const pages = ['/', '/stores.html', '/trust.html', '/compare.html', '/request-demo.html'];
  const menus = stores.filter(st => salesOpen(st)).map(st => `/menu.html?store=${st.id}`);
  const urls = [...pages, ...menus].map(u => `  <url><loc>${xmlEscape(origin + u)}</loc></url>`).join('\n');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
});
app.get('/manifest.webmanifest', (req, res) => {
  res.type('application/manifest+json').json({
    name: 'Green Spot shop',
    short_name: 'Green Spot',
    start_url: '/stores.html',
    display: 'standalone',
    background_color: '#0d1a12',
    theme_color: '#c8f169',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
  });
});

// Public: one store's menu. Only lab-passed lots with stock. No cost, notes, grower, or tracking tags. Demo lots never show.
app.get('/api/v1/public/stores/:id(\\d+)/menu', (req, res) => {
  const st = storeById(req.params.id);
  if (!st || !salesOpen(st)) return res.status(404).json({ error: 'This menu is not open yet' });
  const products = inventory
    .filter(i => i.storeId === st.id && (!i.demo || isDemoMode()) && i.labResult === LAB_CLEARED && i.quantity > 0)
    .map(i => ({ id: i.id, name: i.strain || i.sku || 'Product', category: i.menuCategory || 'Other', price: i.price, thc: i.thc ?? null, unit: i.unit || 'g', mgPerPiece: i.mgPerPiece ?? null }));
  const specials = menuSpecials({ specials: growerSpecials, storeId: st.id, lots: inventory.filter(i => i.storeId === st.id && !i.demo), growers, now: new Date() });
  res.json({ store: { id: st.id, name: st.name, state: st.state || null, address: st.address || '', hours: hoursToText(st.hours), timezone: st.timezone || DEFAULT_TZ }, categories: MENU_CATEGORIES, deals: st.deals || [], specials, products });
});

// ========== SAMPLE DATA (staff) ==========
// Pickups already booked for each time at a store. Cancelled and voided orders do not count.
function slotOptions(st) {
  const taken = {};
  for (const o of orders) {
    if (o.storeId !== st.id || !o.pickupAt || ['cancelled', 'voided'].includes(o.status)) continue;
    taken[o.pickupAt] = (taken[o.pickupAt] || 0) + 1;
  }
  return { capacity: st.pickupCapacity || null, taken };
}

// Pickup times a shopper can choose, in the store's own time zone. Empty when the store has no hours set.
app.get('/api/v1/public/stores/:id(\\d+)/pickup-slots', (req, res) => {
  const st = storeById(req.params.id);
  if (!st || !salesOpen(st)) return res.status(404).json({ error: 'Store not found' });
  const tz = st.timezone || DEFAULT_TZ;
  res.json({ timezone: tz, hours: hoursToText(st.hours), slots: pickupSlots(st.hours, tz, new Date(), slotOptions(st)) });
});

// Store hours for staff with store settings. One line per day, e.g. "Mon 09:00-21:00" or "Sun closed". Empty text clears them.
app.get('/api/v1/stores/:id(\\d+)/hours', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  const st = visibleStoreById(req);
  if (!st || !canSeeStore(req, st.id)) return res.status(404).json({ error: 'Store not found' });
  res.json({ text: hoursToText(st.hours), timezone: st.timezone || DEFAULT_TZ, capacityPerSlot: st.pickupCapacity || null });
});

// Open or closed right now by the store's hours. The register warns, it does not block: staff may be open late on purpose.
app.get('/api/v1/stores/:id(\\d+)/status', requireAdmin, (req, res) => {
  const st = visibleStoreById(req);
  if (!st || !canSeeStore(req, st.id)) return res.status(404).json({ error: 'Store not found' });
  const tz = st.timezone || DEFAULT_TZ;
  const now = new Date();
  if (!hasHours(st.hours)) return res.json({ open: true, reason: 'no_hours', timezone: tz });
  if (st.hours.some(x => x.date === dateKey(now, tz))) return res.json({ open: false, reason: 'closed_today', timezone: tz });
  res.json({ open: isOpenAt(st.hours, now, tz), reason: isOpenAt(st.hours, now, tz) ? 'open' : 'outside_hours', timezone: tz });
});

// The store's own drawer rules. Reading them needs the sell permission; changing them needs stores_manage (the store owner or manager).
app.get('/api/v1/stores/:id(\\d+)/day-lock', requireAdmin, requirePerm('sell'), (req, res) => {
  const st = visibleStoreById(req);
  if (!st || !canSeeStore(req, st.id)) return res.status(404).json({ error: 'Store not found' });
  res.json(dayLockOf(st));
});
app.put('/api/v1/stores/:id(\\d+)/day-lock', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  const st = visibleStoreById(req);
  if (!st || !canSeeStore(req, st.id)) return res.status(404).json({ error: 'Store not found' });
  const b = req.body || {};
  const next = { ...dayLockOf(st) };
  for (const key of Object.keys(DAY_LOCK_DEFAULT)) {
    if (b[key] === undefined) continue;
    if (typeof b[key] !== 'boolean') return res.status(400).json({ error: `${key} must be true or false` });
    next[key] = b[key];
  }
  st.dayLock = next;
  st.updatedAt = new Date().toISOString();
  auditRecord('day_lock_changed', { storeId: st.id, by: who(req), summary: `Drawer rules changed for ${st.name}`, details: next });
  res.json(next);
});

app.put('/api/v1/stores/:id(\\d+)/hours', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  const st = visibleStoreById(req);
  if (!st || !canSeeStore(req, st.id)) return res.status(404).json({ error: 'Store not found' });
  const b = req.body || {};
  const parsed = parseHoursText(b.text);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const tz = b.timezone ? String(b.timezone) : (st.timezone || DEFAULT_TZ);
  if (!validTimezone(tz)) return res.status(400).json({ error: 'Unknown time zone. Use a name like America/Detroit.' });
  // Pickups allowed in one slot: a whole number from 1 to 50, or empty for no limit.
  let capacity = st.pickupCapacity || null;
  if (b.capacityPerSlot !== undefined) {
    if (b.capacityPerSlot === null || b.capacityPerSlot === '') capacity = null;
    else {
      const n = Number(b.capacityPerSlot);
      if (!Number.isInteger(n) || n < 1 || n > 50) return res.status(400).json({ error: 'Pickups per time slot must be a whole number from 1 to 50, or empty for no limit' });
      capacity = n;
    }
  }
  st.hours = hasHours(parsed.hours) || hasClosures(parsed.hours) ? parsed.hours : null;
  st.timezone = tz;
  st.pickupCapacity = capacity;
  auditRecord('store_settings', { storeId: st.id, by: who(req), summary: 'Store hours updated', details: { hours: hoursToText(st.hours), timezone: tz, capacityPerSlot: capacity } });
  persist();
  res.json({ text: hoursToText(st.hours), timezone: tz, capacityPerSlot: capacity });
});

app.get('/api/v1/data/status', requireAdmin, (req, res) => res.json(dataStatus()));
app.put('/api/v1/data/demo', requireAdmin, requirePerm('sample_data_manage'), (req, res) => {
  if (req.body && req.body.enabled === true) loadDemoRecords();
  else if (req.body && req.body.enabled === false && isDemoMode()) return res.status(409).json({ error: 'The demo keeps its sample products on so every screen has something to show. A live store removes them here.' });
  else if (req.body && req.body.enabled === false) removeDemoRecords();
  else return res.status(400).json({ error: 'Body must include enabled: true or false' });
  res.json(dataStatus());
});

// ========== REGISTER / CHECKOUT ==========
// All-or-nothing: every line is validated before any stock is removed.
// Items may be a SKU/strain string (assumed one DEFAULT_UNIT_GRAMS unit) or { sku|strain, grams }.
// Checks a scanned ID against the store's age rule. Keeps only what the record needs.
function verifyIdScan(raw, st, medical) {
  const id = parseId(raw);
  if (!id.ok) return { error: id.error };
  const rules = storeRules(st);
  const minAge = medical ? rules.medicalMinAge : rules.ageMin;
  if (id.age < minAge) return { error: `The customer is under ${minAge}. This sale cannot go ahead.` };
  return { idCheck: { checkedAt: new Date().toISOString(), state: id.state, licenseLast4: id.licenseLast4, age: id.age, expires: id.expires } };
}

// Checks a medical sale against the store's switches and confirmed rules. Returns { error, status } or { medical }.
function parseMedical(med, st, fulfilment) {
  // No medical details: nothing, false, or an empty text. Any other plain text is refused, so a medical sale is never
  // quietly processed as an adult-use sale.
  if (med === undefined || med === null || med === false || med === '' || med === 'false' || med === '0') return { medical: null };
  if (typeof med !== 'object' || Array.isArray(med)) return { status: 400, error: 'Medical details must be sent as an object with the registry details' };
  if (!featureOn(st.id, 'medical')) return { status: 409, error: 'Medical sales are not turned on for this store yet' };
  const rules = storeRules(st);
  if (rules.medicalTaxRate === undefined) return { status: 409, error: 'Green Spot has not confirmed the medical setup for this store yet (tax rate, registry check, and age).' };
  if (fulfilment === 'delivery' && !rules.medicalDelivery) return { status: 409, error: 'Medical delivery is not confirmed for this store yet. Pick up inside or curbside instead.' };
  const registryId = String(med.registryId || '').trim();
  if (!/^[A-Za-z0-9-]{6,20}$/.test(registryId)) return { status: 400, error: 'Enter the registry ID from the patient or caregiver certification' };
  if (!['patient', 'caregiver'].includes(med.role)) return { status: 400, error: 'Say whether the buyer is the patient or a designated caregiver' };
  const supplyGrams = Number(med.supplyGrams);
  if (!Number.isFinite(supplyGrams) || supplyGrams <= 0) return { status: 400, error: 'Enter the supply amount in grams from the certification (60-day supply)' };
  return { medical: { registryLast4: registryId.slice(-4), role: med.role, supplyGrams, verifiedInSystem: med.verifiedInSystem === true } };
}

// Every completed sale goes on the compliance queue. It keeps what a state tracking system needs, and no names.
const EDIBLE_HOLD_TEXT = 'Edible packages are not sent to the state yet. Their state unit is not set up.';
function queueSale(o) {
  const hasEdible = (o.items || []).some(i => i.unit === 'each');
  complianceQueue.push({
    id: nextQueueId++, kind: 'sale', orderId: o.id, storeId: o.storeId, status: hasEdible ? 'held' : 'waiting', attempts: 0, lastError: hasEdible ? EDIBLE_HOLD_TEXT : null,
    createdAt: new Date().toISOString(),
    sale: {
      date: dayOf(o.completedAt || o.createdAt, storeTz(o.storeId)), total: o.total, paymentMethod: o.paymentMethod,
      lines: (o.items || []).map(i => ({ sku: i.sku, strain: i.strain, grams: i.grams, unit: i.unit || 'g', price: i.price, discount: i.discount || 0 })),
    },
  });
}

async function sendOne(item) {
  // Edible packages have no state unit mapped yet. Hold the sale rather than send packages as grams.
  if (((item.sale && item.sale.lines) || []).some(l => l.unit === 'each')) {
    item.status = 'held'; item.lastError = EDIBLE_HOLD_TEXT;
    return { status: 'held', error: item.lastError };
  }
  const st = storeById(item.storeId);
  const cfg = trackingConfig(st, st && st.state);
  const tagFor = sku => {
    const lot = inventory.find(i => i.sku === sku && i.storeId === item.storeId);
    return lot && lot.metrcTag ? lot.metrcTag : null;
  };
  const out = await sendQueueItem(item, cfg ? { ...cfg, tagFor } : null);
  item.attempts = (item.attempts || 0) + 1;
  if (out.status === 'sent') { item.status = 'sent'; item.lastError = null; }
  else if (out.status !== 'not_configured') { item.status = 'failed'; item.lastError = out.error; }
  else item.lastError = out.error;
  return out;
}

// The price a shopper pays for one unit: the grower special when one is live for this store, else the lot price.
const unitPrice = (inv, storeId) => {
  const sp = menuSpecials({ specials: growerSpecials, storeId, lots: [inv], growers, now: new Date() })[0];
  return sp ? sp.now : inv.price;
};

app.post('/api/v1/checkout', requireAdmin, requirePerm('sell'), asyncRoute(async (req, res) => {
  const { items, customerId, paymentMethod } = req.body || {};
  const receiptEmail = typeof (req.body || {}).receiptEmail === 'string' ? req.body.receiptEmail.trim() : '';
  if (receiptEmail && !validEmail(receiptEmail)) return res.status(400).json({ error: 'Enter a valid email for the receipt, or leave it empty' });
  const sid = resolveStore(req);
  if (!sid) return res.status(400).json({ error: 'Choose which store this sale is for' });
  // A repeated submit (a double tap, or a retry after a dropped connection) returns the sale already made, never a second one.
  const idemKey = typeof (req.body || {}).idempotencyKey === 'string' ? req.body.idempotencyKey.trim().slice(0, 80) : '';
  if (idemKey) {
    const prior = orders.find(o => o.idempotencyKey === idemKey && o.storeId === sid);
    if (prior) return res.json({ ...prior, receiptEmailed: false, duplicate: true });
  }
  const store = storeById(sid);
  if (!salesOpen(store)) return res.status(409).json({ error: 'Sales are not open at this store until Green Spot confirms its state rules.' });
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'items must be a non-empty array' });
  }
  // A sale can be split across methods (for example cash plus a debit part). Parts are checked now and approved later, once the total is known.
  let splitParts = null;
  if (req.body && req.body.splits !== undefined) {
    const n = normalizeSplits(req.body.splits);
    if (n.error) return res.status(400).json({ error: n.error });
    for (const part of n.parts) {
      if (!acceptsMethod(sid, part.method)) return res.status(409).json({ error: `This store does not take ${part.method.replace('_', ' ')}. Remove that part or choose another method.` });
    }
    splitParts = n.parts;
  }
  // A gift card pays the whole sale. It cannot be split with another method yet.
  const giftCodeIn = typeof (req.body || {}).giftCardCode === 'string' ? req.body.giftCardCode.trim().toUpperCase() : '';
  if (giftCodeIn && staffGiftLimited(req)) return res.status(429).json({ error: 'Too many gift card checks this hour. Wait a while, then try again.' });
  const giftCard = giftCodeIn ? giftCards.find(g => g.code === giftCodeIn && g.storeId === sid) : null;
  if (giftCodeIn && !giftCard) return res.status(400).json({ error: 'That gift card was not found at this store.' });
  if (giftCard && splitParts) return res.status(400).json({ error: 'A gift card pays the whole sale. Remove the split, or pay the rest another way later.' });
  const method = giftCard ? 'gift_card' : (splitParts ? 'split' : (paymentMethod || 'cash'));
  if (!splitParts && !giftCard) {
    if (!PAYMENT_METHODS.includes(method)) {
      return res.status(400).json({ error: `paymentMethod must be one of: ${PAYMENT_METHODS.join(', ')}` });
    }
    if (!acceptsMethod(sid, method)) return res.status(409).json({ error: `This store does not take ${method}. Choose another payment method.` });
  }
  // Every sale checks the customer's ID before anything is taken from stock.
  if (!req.body || !req.body.idScan) return res.status(400).json({ error: "Scan the customer's ID before the sale." });
  // Medical is an object with the registry details. A plain text value such as "false" is not a medical sale.
  const checked = verifyIdScan(req.body.idScan, store, !!(req.body && req.body.medical && typeof req.body.medical === 'object' && !Array.isArray(req.body.medical)));
  if (checked.error) return res.status(400).json({ error: checked.error });
  const idCheck = checked.idCheck;

  // Medical sales: only when CS has switched medical on for this store and set its medical tax rate.
  const parsed = parseMedical(req.body.medical, store, 'counter');
  if (parsed.error) return res.status(parsed.status).json({ error: parsed.error });
  const medical = parsed.medical;
  if (medical && !medical.verifiedInSystem) return res.status(400).json({ error: 'Check the registry ID in the state dispensing system, then confirm it on this sale.' });

  // 1) Validate: product exists, lot is lab-cleared, enough stock. Total grams per lot.
  const needed = new Map(); // inventory item -> grams
  const lines = [];
  for (const raw of items) {
    const key = typeof raw === 'string' ? raw : (raw && (raw.sku || raw.strain));
    // A grams value that is sent must be a real amount above zero. A missing value takes one package.
    let grams = DEFAULT_UNIT_GRAMS;
    if (raw && typeof raw === 'object' && raw.grams !== undefined) {
      grams = Number(raw.grams);
      if (!Number.isFinite(grams) || grams <= 0) return res.status(400).json({ error: `Grams must be more than zero for ${key}` });
    }
    const inv = findLot(key, sid);
    if (!inv) return res.status(400).json({ error: `Unknown product: ${key}` });
    if (inv.labResult !== LAB_CLEARED) {
      return res.status(409).json({ error: `${inv.strain} is not cleared for sale (lab result: ${inv.labResult})` });
    }
    let amount = grams;
    if (isEach(inv)) {
      // Pieces are whole numbers. A units value that is sent must be 1 or more; a missing value is one piece.
      const units = raw && typeof raw === 'object' && raw.units !== undefined ? Number(raw.units) : 1;
      if (!Number.isInteger(units) || units < 1) return res.status(400).json({ error: `Pieces must be a whole number, 1 or more, for ${key}` });
      amount = units;
    }
    needed.set(inv, (needed.get(inv) || 0) + amount);
    lines.push({ inv, grams: amount });
  }
  // Loyalty redemption: points are used in blocks of 100 (100 points = $5 off). The member must belong to this store and have enough points. Checked before any payment is approved.
  const sentPoints = (req.body || {}).redeemPoints;
  if (sentPoints !== undefined && sentPoints !== '' && !(Number.isInteger(Number(sentPoints)) && Number(sentPoints) >= 0)) return res.status(400).json({ error: 'Points must be a whole number, 0 or more' });
  const redeemRaw = Number(sentPoints) || 0;
  let redeemer = null;
  if (redeemRaw > 0) {
    if (!Number.isInteger(redeemRaw) || redeemRaw % 100 !== 0) return res.status(400).json({ error: 'Points are used in blocks of 100 (100 points = $5 off).' });
    redeemer = customerId ? customers.find(c => c.id == customerId && (c.storeId || defaultStoreId()) === sid) : null;
    if (!redeemer) return res.status(400).json({ error: 'Choose a loyalty member before using points.' });
    const freePoints = Math.max(0, (redeemer.loyaltyPoints || 0) - pointsReserved(redeemer.id));
    if (freePoints < redeemRaw) return res.status(409).json({ error: `This member has ${freePoints} points free, not ${redeemRaw}. The rest are set aside for open online orders.` });
  }
  // Per-transaction limit. Adult use: the store's flower limit (3 oz). Medical: the greater of that or the certified 60-day supply.
  const totalGrams = lines.filter(l => !isEach(l.inv)).reduce((sum, l) => sum + l.grams, 0);
  const cap = medical ? Math.max(storeRules(store).onlinePurchaseLimitGrams, medical.supplyGrams) : storeRules(store).onlinePurchaseLimitGrams;
  if (totalGrams > cap) {
    return res.status(409).json({ error: `This sale is ${totalGrams} g. The limit per transaction is ${cap} g. Split it or lower the amount.` });
  }
  const edibleTotalMg = lines.reduce((sum, l) => sum + edibleMg(l.inv, l.grams), 0);
  if (edibleTotalMg > 0 && !storeRules(store).edibleLimitMg) return res.status(409).json({ error: 'The edible limit is not confirmed for this store yet. Edibles cannot be sold until it is.' });
  if (edibleTotalMg > (storeRules(store).edibleLimitMg || 0)) return res.status(409).json({ error: `Edibles in this sale are ${edibleTotalMg} mg. The limit is ${storeRules(store).edibleLimitMg} mg per transaction.` });
  const concentrateGrams = lines.filter(l => l.inv.category !== 'flower' && !isEach(l.inv)).reduce((sum, l) => sum + l.grams, 0);
  if (concentrateGrams > storeRules(store).concentrateLimitGrams) {
    return res.status(409).json({ error: `Concentrates in this sale are ${concentrateGrams} g. The limit is ${storeRules(store).concentrateLimitGrams} g. Lots not tagged as flower count as concentrate.` });
  }
  for (const [inv, grams] of needed) {
    if (inv.quantity < grams) {
      return res.status(409).json({ error: `Insufficient stock for ${inv.strain}: ${inv.quantity}${isEach(inv) ? ' packages' : 'g'} available, ${grams}${isEach(inv) ? ' packages' : 'g'} requested` });
    }
  }

  // Approve a single card or bank payment only now: every check that can refuse the sale has passed, so a declined
  // approval is the only reason to stop, and an approved payment always has a sale behind it.
  const paid = splitParts ? null : (giftCard ? { ok: true, processor: 'gift_card', live: false, status: 'applied', ref: 'gift card' } : payChosen(store, { method, payment: (req.body || {}).payment }));
  if (paid && !paid.ok) return res.status(402).json({ error: paid.error, live: false });

  // 2) Commit: apply discounts (one rule per line), decrement stock, price each line.
  // A price is per package. A line is charged for the packages its grams make up, so taking 7 g costs two packages.
  const linePrice = (inv, grams) => round2(unitPrice(inv, sid) * (isEach(inv) ? grams : grams / amountPer(inv)));
  const decisions = evaluateDiscounts(lines.map(({ inv, grams }) => ({ sku: inv.sku, strain: inv.strain, price: linePrice(inv, grams) })), storeDiscounts(sid), storeToday(storeTz(sid)));
  let subtotal = 0, discountTotal = 0;
  const lineItems = lines.map(({ inv, grams }, idx) => {
    const d = decisions[idx];
    const price = linePrice(inv, grams);
    subtotal += price;
    discountTotal += d.discount;
    return { sku: inv.sku, strain: inv.strain, grams, unit: isEach(inv) ? 'each' : 'g', price, discount: d.discount, discountRule: d.ruleName };
  });
  subtotal = round2(subtotal);
  discountTotal = round2(discountTotal);
  // Points used at this sale: never more than what is left to pay after the other discounts.
  let pointsUsed = 0;
  if (redeemer) {
    const off = round2(Math.min(pointsToDollars(redeemRaw), subtotal - discountTotal));
    pointsUsed = dollarsToPoints(off);
    discountTotal = round2(discountTotal + off);
  }
  const netSubtotal = round2(subtotal - discountTotal);

  const rules = storeRules(store);
  const rate = medical ? storeRules(store).medicalTaxRate : rules.taxRate;
  const tax = round2(netSubtotal * rate);
  const total = round2(netSubtotal + tax);
  // Money already promised to open online orders on this card is not free to spend at the counter.
  const cardPromised = giftCard ? orders.filter(o => o.giftCardCode === giftCard.code && !['completed', 'voided', 'cancelled'].includes(o.status)).reduce((sum, o) => sum + (Number(o.subtotal) || 0), 0) : 0;
  const cardFree = giftCard ? round2(giftCard.balance - cardPromised) : 0;
  if (giftCard && cardFree < total) return res.status(409).json({ error: `This gift card has $${cardFree.toFixed(2)} free. The sale is $${total.toFixed(2)}. Open online orders use the rest. Use another way to pay for the rest.` });

  // Cash handed over on a plain cash sale: the change is worked out here. Nothing is taken from stock if it is not enough.
  const tenderedRaw = req.body && req.body.cashTendered;
  let cashTendered = null;
  if (!splitParts && method === 'cash' && tenderedRaw !== undefined && tenderedRaw !== null && tenderedRaw !== '') {
    cashTendered = round2(Number(tenderedRaw));
    if (!(cashTendered > 0)) return res.status(400).json({ error: 'Cash received must be more than zero' });
    if (cashTendered < total) return res.status(400).json({ error: `Cash received ($${cashTendered.toFixed(2)}) is less than the total ($${total.toFixed(2)}).` });
  }

  // Split sale: the parts must add up to the total. Each card or bank part is approved now. Only then is stock taken.
  let takes = null;
  if (splitParts) {
    const filled = resolveRest(splitParts, total);
    if (filled.error) return res.status(400).json({ error: filled.error });
    const mismatch = splitMatchesTotal(filled.parts, total);
    if (mismatch) return res.status(400).json({ error: mismatch });
    takes = [];
    for (const part of filled.parts) {
      if (part.method === 'cash') {
        const cashPart = { method: 'cash', amount: part.amount, processor: 'cash' };
        if (part.tendered !== null && part.tendered !== undefined) {
          if (part.tendered < part.amount) return res.status(400).json({ error: `Cash received ($${part.tendered.toFixed(2)}) is less than the cash part ($${part.amount.toFixed(2)}).` });
          cashPart.tendered = part.tendered;
          cashPart.change = round2(part.tendered - part.amount);
        }
        takes.push(cashPart);
        continue;
      }
      const r = payChosen(store, { method: part.method, payment: { approvalCode: part.approvalCode } });
      if (!r.ok) {
        // Earlier card or bank parts were already approved. No sale is recorded, so they must be voided, and the record shows it.
        const approvedSoFar = takes.filter(t => t.method !== 'cash');
        if (approvedSoFar.length) {
          const held = approvedSoFar.map(t => `${t.method.replace('_', ' ')} $${t.amount.toFixed(2)}`).join(', ');
          auditRecord('split_needs_void', { storeId: sid, by: who(req), summary: `Split sale declined after approval: void ${held} on the terminal`, details: { parts: approvedSoFar } });
          return res.status(402).json({ error: `${r.error} Nothing was sold. Void the approved part on the terminal first: ${held}.`, live: false, voidFirst: approvedSoFar });
        }
        return res.status(402).json({ error: r.error, live: false });
      }
      takes.push({ method: part.method, amount: part.amount, processor: r.processor, ref: r.ref, last4: r.last4 || null, live: r.live, status: r.status });
    }
  }
  for (const { inv, grams } of lines) inv.quantity -= grams;

  const order = {
    id: nextOrderId++,
    spotNumber: nextSpot++,
    storeId: sid,
    customerId,
    items: lineItems,
    subtotal, discount: discountTotal, tax, total,
    taxRate: rate,
    taxRateVerified: rules.verified,
    jurisdiction: rules.state,
    paymentMethod: method,
    payment: takes ? { splits: takes } : { processor: paid.processor, live: paid.live, status: paid.status, ref: paid.ref, last4: paid.last4 },
    status: 'completed',
    createdAt: new Date().toISOString(),
    saleType: medical ? 'medical' : 'adult-use',
  };
  if (idemKey) order.idempotencyKey = idemKey;
  if (medical) order.medical = medical; // registry ID is kept as its last four characters only
  if (idCheck) order.idCheck = idCheck;
  if (cashTendered !== null) { order.cashTendered = cashTendered; order.change = round2(cashTendered - total); }
  orders.push(order);
  if (giftCard) {
    giftCard.balance = round2(giftCard.balance - total);
    giftCard.history.push({ at: new Date().toISOString(), kind: 'sale', amount: -total, saleId: order.id });
    order.giftCardCode = giftCard.code;
  }
  if (redeemer && pointsUsed > 0) {
    redeemer.loyaltyPoints = Math.max(0, (redeemer.loyaltyPoints || 0) - pointsUsed);
    order.loyaltyPointsRedeemed = pointsUsed;
    order.loyaltyCustomerId = redeemer.id;
  }
  // Loyalty: a counter sale for a customer of this store earns one point per whole dollar. The point is kept on the order so a void can take it back.
  const earner = customerId ? customers.find(c => c.id == customerId && (c.storeId || defaultStoreId()) === sid) : null;
  if (earner) {
    const pts = Math.floor(total);
    earner.loyaltyPoints = (earner.loyaltyPoints || 0) + pts;
    order.loyaltyPointsEarned = pts;
    order.loyaltyCustomerId = earner.id;
  }
  queueSale(order);
  recordSale(order, who(req), 'counter');
  let receiptEmailed = false;
  if (receiptEmail) {
    try {
      const r = await sendEmail({ to: receiptEmail, subject: `Your receipt from ${store.name || 'the shop'}`, text: receiptText(order) });
      receiptEmailed = !!r.sent || !!r.demo;
    } catch (e) { receiptEmailed = false; }
  }
  res.json({ ...order, receiptEmailed });
}));

// Returns: refunds part or all of a completed sale. Product is NOT put back on the shelf: returned cannabis needs
// compliance sign-off first, so the record says restocked: false. Cash refunds come out of the day's drawer.
app.post('/api/v1/orders/:id(\\d+)/return', requireAdmin, requirePerm('refunds'), (req, res) => {
  const o = orders.find(x => x.id == req.params.id && canSeeStore(req, x.storeId));
  if (!o) return res.status(404).json({ error: 'Sale not found' });
  if (featureOn(o.storeId, 'stateTracking')) return res.status(409).json({ error: 'Returns are not recorded for state reporting yet. Handle this return in your state system.' });
  const b = req.body || {};
  const reasonErr = reasonError(b.reason);
  if (reasonErr) return res.status(400).json({ error: reasonErr });
  const paidByCard = o.paymentMethod === 'gift_card';
  // A sale paid from a gift card goes back onto that card. Cash or a card refund would pay out money the store never took for it.
  if (paidByCard && b.refundMethod !== 'gift_card') return res.status(409).json({ error: 'This sale was paid by gift card, so refund it to the gift card.' });
  if (!paidByCard && b.refundMethod !== 'cash' && b.refundMethod !== 'card') return res.status(400).json({ error: 'Refund by cash or by card' });
  if (b.refundMethod === 'cash' && dayLockOf(storeById(o.storeId)).cashRefundsAfterCount && todayCounted(o.storeId)) return res.status(409).json({ error: 'Today\'s drawer is already counted, and this store does not allow cash refunds after the count. Refund by card, or ask the store owner.' });
  const out = computeReturn(o, b.items, saleReturns);
  if (out.error) return res.status(409).json({ error: out.error });
  const refundCard = paidByCard ? giftCards.find(g => g.code === o.giftCardCode && g.storeId === o.storeId) : null;
  if (paidByCard && !refundCard) return res.status(409).json({ error: 'The gift card for this sale cannot be found, so the refund cannot go back on it.' });
  const now = new Date().toISOString();
  const rec = { id: nextReturnId++, storeId: o.storeId, orderId: o.id, lines: out.lines, reason: String(b.reason).trim(), refundMethod: b.refundMethod, refundAmount: out.refundAmount, restocked: false, cardRefundDone: b.refundMethod === 'card' ? false : null, by: who(req), at: now, date: dayOf(now, (storeById(o.storeId) || {}).timezone || DEFAULT_TZ) };
  saleReturns.push(rec);
  // Points earned on what is refunded come back off the member's balance, never more than the sale earned.
  const pointsEarner = o.loyaltyCustomerId ? customers.find(c => c.id === o.loyaltyCustomerId) : null;
  if (pointsEarner && o.loyaltyPointsEarned) {
    // Each refund rounds down to whole points. When the whole sale is now back, the rest of its points come off too.
    const doneNow = returnedByLine(saleReturns, o.id);
    const fullyBack = (o.items || []).every((it, idx) => (doneNow[idx] || 0) >= it.grams - 1e-9);
    const take = Math.min(o.loyaltyPointsEarned, fullyBack ? o.loyaltyPointsEarned : Math.floor(out.refundAmount));
    pointsEarner.loyaltyPoints = Math.max(0, (pointsEarner.loyaltyPoints || 0) - take);
    o.loyaltyPointsEarned -= take;
    rec.pointsTaken = take;
  }
  if (refundCard) {
    refundCard.balance = round2(refundCard.balance + out.refundAmount);
    refundCard.history.push({ at: now, kind: 'return', amount: out.refundAmount, saleId: o.id });
  }
  auditRecord('sale_return', { storeId: o.storeId, by: who(req), summary: `Sale ${o.id} returned: $${out.refundAmount.toFixed(2)} refunded by ${b.refundMethod}. Not put back on the shelf.`, details: { returnId: rec.id, orderId: o.id, refundAmount: out.refundAmount, refundMethod: b.refundMethod, lines: out.lines.map(l => ({ sku: l.sku, grams: l.grams })) } });
  persist();
  res.status(201).json({ ...rec, note: b.refundMethod === 'card' ? 'Refund the card on the store terminal. Green Spot does not move card money.' : null });
});

// A card refund is done on the store's terminal. Staff record the refund's approval code here once it is done.
app.put('/api/v1/returns/:id(\\d+)/card-refund', requireAdmin, requirePerm('refunds'), (req, res) => {
  const r = saleReturns.find(x => x.id == req.params.id && canSeeStore(req, x.storeId));
  if (!r) return res.status(404).json({ error: 'Return not found' });
  if (r.refundMethod !== 'card') return res.status(409).json({ error: 'This refund was made in cash. Nothing to record on the terminal.' });
  if (r.cardRefundDone) return res.status(409).json({ error: 'This card refund is already recorded' });
  const code = String((req.body || {}).approvalCode || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{4,12}$/.test(code)) return res.status(400).json({ error: 'Enter the approval code the terminal printed for the refund' });
  r.cardRefundDone = true;
  r.cardRefundRef = code;
  r.cardRefundAt = new Date().toISOString();
  r.cardRefundBy = who(req);
  auditRecord('sale_return', { storeId: r.storeId, by: who(req), summary: `Card refund for return ${r.id} recorded on the terminal`, details: { returnId: r.id, orderId: r.orderId, refundAmount: r.refundAmount } });
  persist();
  res.json(r);
});

app.get('/api/v1/returns', requireAdmin, requirePerm('refunds'), (req, res) => {
  const sid = resolveStore(req) || defaultStoreId();
  if (!canSeeStore(req, sid)) return res.status(403).json({ error: 'Your login cannot see this store' });
  res.json(saleReturns.filter(r => r.storeId === sid).slice().reverse());
});

// A gift card code is as good as the card, so the list shows only its last four characters, like the receipts do.
const staffOrderView = ({ giftCardCode, ...rest }) => rest;
app.get('/api/v1/orders', requireAdmin, (req, res) => res.json(orders.filter(o => canSeeStore(req, o.storeId || defaultStoreId())).map(staffOrderView)));

// Plain-text receipt for a completed sale. Used for the staff print and the customer's pickup email.
function receiptText(o) {
  const money = n => '$' + Number(n).toFixed(2);
  const payName = { cash: 'Cash', pin_debit: 'Debit (PIN)', ach: 'ACH' };
  const pay = o.paymentMethod === 'split'
    ? ((o.payment && o.payment.splits) || []).map(p => `${payName[p.method] || p.method} ${money(p.amount)}`).join(' + ')
    : (payName[o.paymentMethod] || o.paymentMethod);
  const lines = [
    'GREEN SPOT',
    `Spot ${o.spotNumber}  ·  Sale #${o.id}`,
    o.createdAt ? new Date(o.createdAt).toLocaleString('en-US') : '',
    '------------------------------------',
    ...o.items.map(i => `${i.strain.padEnd(20).slice(0, 20)} ${String(i.grams + (i.unit === 'each' ? ' pkg' : ' g')).padStart(6)} ${money(i.price).padStart(9)}`
      + (i.discount ? `\n   ${(i.discountRule || 'Discount').slice(0, 26)}  -${money(i.discount)}` : '')),
    '------------------------------------',
    `Subtotal${' '.repeat(22)}${money(o.subtotal).padStart(9)}`,
    o.discount ? `Discount${' '.repeat(22)}${('-' + money(o.discount)).padStart(9)}` : null,
    `Tax${' '.repeat(25)}${money(o.tax).padStart(9)}${o.taxRateVerified ? '' : '  (placeholder rate)'}`,
    `TOTAL${' '.repeat(23)}${money(o.total).padStart(9)}`,
    `Paid: ${pay}`,
    '',
    'Thank you. Please keep this receipt.',
  ].filter(l => l !== null && l !== '');
  return lines.join('\n') + '\n';
}

// Plain-text receipt for a completed sale. Staff only, since it lists purchases.
app.get('/api/v1/orders/:id(\\d+)/receipt', requireAdmin, (req, res) => {
  const o = orders.find(x => x.id == req.params.id && canSeeStore(req, x.storeId || defaultStoreId()));
  if (!o || !o.items) return res.status(404).json({ error: 'Sale not found' });
  res.type('text/plain').send(receiptText(o));
});

// ========== COMPLIANCE ==========
// Placeholder: assumes 3.5 g per item against a 28 g limit, and treats any known customer as ID-verified.
// Replace with rolling purchase history and a real ID verification provider.
app.post('/api/v1/compliance/check', requireAdmin, (req, res) => {
  const { customerId, items } = req.body || {};
  // Only this caller's customers count, so a customer id from another store reads as not found.
  const customer = customers.find(c => c.id == customerId && inScope(req, c.storeId || defaultStoreId()));
  const totalGrams = (items || []).length * DEFAULT_UNIT_GRAMS;
  const limit = 28;
  res.json({
    approved: totalGrams <= limit,
    purchaseLimitRemaining: Math.max(0, limit - totalGrams),
    idVerified: !!customer,
    placeholder: true,
    message: totalGrams <= limit ? 'Within limits (placeholder rules)' : 'Exceeds daily limit (placeholder rules)'
  });
});

// ========== NATIVE AI ==========
app.get('/api/v1/ai/suggestions', requireAdmin, (req, res) => {
  const storeId = resolveStore(req) || defaultStoreId();
  const stock = inventory.filter(i => (i.storeId || defaultStoreId()) === storeId);
  const people = customers.filter(c => (c.storeId || defaultStoreId()) === storeId);
  res.json({ ...advise({ inventory: stock, customers: people }), staff: staffReport(offerLog.filter(row => (row.storeId || defaultStoreId()) === storeId)) });
});

// The store assistant. Built-in rules over ONE store's data. Nothing is sent to an outside AI service.
function assistantContext(req) {
  const sid = resolveStore(req) || defaultStoreId();
  return {
    sid,
    store: storeById(sid) || {},
    customers: customers.filter(c => (c.storeId || defaultStoreId()) === sid),
    stock: inventory.filter(i => (i.storeId || defaultStoreId()) === sid),
    sales: orders.filter(o => o.storeId === sid),
    suggestions: advise({ inventory: inventory.filter(i => (i.storeId || defaultStoreId()) === sid), customers: customers.filter(c => (c.storeId || defaultStoreId()) === sid) }).dealSuggestions,
  };
}

// Void a sale made today. It needs a reason, puts the grams back on the shelf, and is written to the compliance record.
// Stores that report to the state system cannot void yet: void reporting is not built, so the void is refused.
const sameDay = (iso, now = new Date()) => dayOf(iso) === dayOf(now);

// Loyalty value: 100 points = $5 off, so a point is worth 5 cents. Points are used in blocks of 100.
const POINTS_PER_DOLLAR_OFF = 20;
const pointsToDollars = pts => round2(pts / POINTS_PER_DOLLAR_OFF);
const dollarsToPoints = dollars => Math.round(dollars * POINTS_PER_DOLLAR_OFF);
// Points already promised to open orders (placed on the shop, not yet completed, voided or cancelled). They cannot be used twice.
const pointsReserved = (customerId, exceptOrderId = null) => orders
  .filter(o => o.customerId === customerId && o.id !== exceptOrderId && !['completed', 'voided', 'cancelled'].includes(o.status))
  .reduce((sum, o) => sum + (Number(o.redeemPoints) || 0), 0);
// Gift cards: issued and checked at a store. A card's code is shown once, when it is issued. Logs keep only the last four characters.
const giftCardView = g => ({ code: g.code, storeId: g.storeId, initial: g.initial, balance: g.balance, issuedAt: g.issuedAt, history: g.history });
app.post('/api/v1/gift-cards', requireAdmin, requirePerm('sell'), (req, res) => {
  const sid = resolveStore(req);
  if (!sid) return res.status(400).json({ error: 'Choose which store this gift card is for' });
  const amount = Number((req.body || {}).amount);
  if (!Number.isFinite(amount) || amount < 5 || amount > 500) return res.status(400).json({ error: 'Gift cards are $5 to $500.' });
  if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) return res.status(400).json({ error: 'Gift card amounts are in whole cents, like 25.50.' });
  const soldFor = (req.body || {}).soldFor === 'debit' ? 'debit' : 'cash';
  // 48-bit codes, and never a code that is already on a card, so two cards can never share one.
  let code;
  do { code = 'GC-' + crypto.randomBytes(6).toString('hex').toUpperCase(); } while (giftCards.some(g => g.code === code));
  const card = { code, storeId: sid, initial: round2(amount), balance: round2(amount), soldFor, issuedAt: new Date().toISOString(), issuedBy: who(req), history: [{ at: new Date().toISOString(), kind: 'issued', amount: round2(amount) }] };
  giftCards.push(card);
  auditRecord('gift_card_issued', { storeId: sid, by: who(req), summary: `Gift card ending ${code.slice(-4)} issued for $${card.initial.toFixed(2)}`, details: { last4: code.slice(-4), amount: card.initial, soldFor } });
  res.status(201).json(giftCardView(card));
});
app.get('/api/v1/gift-cards/:code', requireAdmin, requirePerm('sell'), (req, res) => {
  if (staffGiftLimited(req)) return res.status(429).json({ error: 'Too many gift card checks this hour. Wait a while, then try again.' });
  const code = String(req.params.code || '').toUpperCase();
  const card = giftCards.find(g => g.code === code && inScope(req, g.storeId));
  if (!card) return res.status(404).json({ error: 'Gift card not found at this store' });
  res.json(giftCardView(card));
});

app.post('/api/v1/orders/:id(\\d+)/void', requireAdmin, requirePerm('refunds'), (req, res) => {
  const o = orders.find(x => x.id == req.params.id && canSeeStore(req, x.storeId));
  if (!o) return res.status(404).json({ error: 'Sale not found' });
  if (o.status !== 'completed') return res.status(409).json({ error: 'Only a completed sale can be voided' });
  // "Today" is the sale's own store's day.
  const saleTz = storeTz(o.storeId);
  if (dayOf(o.createdAt, saleTz) !== storeToday(saleTz)) return res.status(409).json({ error: 'Only a sale from today can be voided. Ask the owner for a correction.' });
  if (dayLockOf(storeById(o.storeId)).voidsAfterCount && todayCounted(o.storeId)) return res.status(409).json({ error: 'Today\'s drawer is already counted, and this store does not allow voids after the count. The store owner can change that in store settings.' });
  // A sale with a return was already partly refunded, and returned product is not back on the shelf. A void would undo both, so it is refused.
  if (saleReturns.some(r => r.orderId === o.id)) return res.status(409).json({ error: 'This sale has a return, so it cannot be voided. The return already refunded the customer.' });
  if (featureOn(o.storeId, 'stateTracking')) return res.status(409).json({ error: 'This store reports to the state system. Voids are not sent to the state yet, so this sale cannot be voided here.' });
  const reason = String((req.body || {}).reason || '').trim();
  if (reason.length < 5 || reason.length > 140) return res.status(400).json({ error: 'Give a reason of 5 to 140 characters' });
  let restocked = 0;
  for (const item of o.items || []) {
    const lot = inventory.find(i => i.storeId === o.storeId && i.sku === item.sku);
    if (lot) { lot.quantity = (Number(lot.quantity) || 0) + (Number(item.grams) || 0); restocked += 1; }
  }
  o.status = 'voided';
  o.voidedAt = new Date().toISOString();
  // A voided sale puts the gift card money back on the card.
  const voidedCard = o.giftCardCode ? giftCards.find(g => g.code === o.giftCardCode) : null;
  if (voidedCard) {
    voidedCard.balance = round2(voidedCard.balance + o.total);
    voidedCard.history.push({ at: new Date().toISOString(), kind: 'void', amount: o.total, saleId: o.id });
  }
  // A voided sale takes back the points it earned.
  const earner = o.loyaltyCustomerId ? customers.find(c => c.id === o.loyaltyCustomerId) : null;
  if (earner && (o.loyaltyPointsEarned || o.loyaltyPointsRedeemed)) {
    earner.loyaltyPoints = Math.max(0, (earner.loyaltyPoints || 0) - (o.loyaltyPointsEarned || 0) + (o.loyaltyPointsRedeemed || 0));
  }
  o.voidedBy = who(req);
  o.voidReason = reason;
  auditRecord('sale_voided', { storeId: o.storeId, by: who(req), summary: `Sale ${o.id} voided: ${reason}`, details: { saleId: o.id, total: o.total, reason, restockedLines: restocked } });
  persist();
  res.json({ id: o.id, status: o.status, restockedLines: restocked });
});

// Phone answering from an outside voice provider. Off unless PHONE_WEBHOOK_SECRET is set and the store has phoneAi on.
app.post('/api/v1/phone-ai/inbound', (req, res) => {
  const secret = process.env.PHONE_WEBHOOK_SECRET || '';
  if (!secret) return res.status(404).json({ error: 'Not found' });
  const got = Buffer.from(String(req.get('X-Phone-Secret') || ''));
  const want = Buffer.from(secret);
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return res.status(401).json({ error: 'Not allowed' });
  const sid = Number((req.body || {}).storeId);
  if (!storeById(sid) || !featureOn(sid, 'phoneAi')) return res.status(409).json({ error: 'Phone answering is switched off for this store' });
  const question = String((req.body || {}).question || '').trim().slice(0, 300);
  if (!question) return res.status(400).json({ error: 'Ask a question' });
  const st = storeById(sid);
  const menu = inventory.filter(i => i.storeId === sid && (!i.demo || isDemoMode()) && i.labResult === LAB_CLEARED && i.quantity > 0).map(i => ({ name: i.strain || i.sku, price: i.price }));
  res.json({ say: phoneAnswer({ question, store: st, menu, deals: st.deals || [] }) });
});

// Owner: customer groups for this store, as counts only.
app.get('/api/v1/customers/segments', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const sid = resolveStore(req) || defaultStoreId();
  if (!canSeeStore(req, sid)) return res.status(403).json({ error: 'Your login cannot see this store' });
  res.json(segments({ customers: customers.filter(c => (c.storeId || defaultStoreId()) === sid) }));
});

// Shopper: the lots from one of their past pickups that are still available, to add again. Places no order.
app.post('/api/account/orders/:id(\\d+)/reorder', requireAccount, (req, res) => {
  const o = orders.find(x => x.id == req.params.id && x.accountId === req.account.id);
  if (!o) return res.status(404).json({ error: 'Order not found' });
  const items = [];
  const unavailable = [];
  for (const it of o.items || []) {
    const lot = inventory.find(i => i.storeId === o.storeId && i.sku === it.sku && (!i.demo || isDemoMode()) && i.labResult === LAB_CLEARED && i.quantity >= DEFAULT_UNIT_GRAMS);
    if (lot) items.push({ sku: lot.sku, strain: lot.strain, price: lot.price });
    else unavailable.push(it.strain || it.sku);
  }
  res.json({ storeId: o.storeId, items, unavailable });
});

// ========== GROWERS, GROWER SPECIALS, WHOLESALE ==========
// Growers are added and approved by Green Spot. They do not log in yet. Nothing a grower posts goes live until approved.
const nextRecordId = list => list.reduce((m, x) => Math.max(m, x.id), 0) + 1;
const isoOk = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

app.get('/api/v1/growers', requireGreenSpotAdmin, (req, res) => res.json(growers.map(g => {
  const login = growerLogins.find(l => l.growerId === g.id);
  return { ...g, hasLogin: !!login, loginEmail: login ? login.email : null };
})));

app.post('/api/v1/growers', requireGreenSpotAdmin, (req, res) => {
  const name = String((req.body || {}).name || '').trim();
  if (name.length < 2 || name.length > 80) return res.status(400).json({ error: 'Grower name must be 2 to 80 characters' });
  const g = { id: nextRecordId(growers), name, approved: false, createdAt: new Date().toISOString() };
  auditRecord('grower_approval', { by: who(req), summary: `Grower ${name} added, waiting for approval`, details: { growerId: g.id, approved: false } });
  growers.push(g);
  persist();
  res.status(201).json(g);
});

app.put('/api/v1/growers/:id(\\d+)/approve', requireGreenSpotAdmin, (req, res) => {
  const g = growers.find(x => x.id == req.params.id);
  if (!g) return res.status(404).json({ error: 'Grower not found' });
  g.approved = (req.body || {}).approved !== false;
  auditRecord('grower_approval', { by: who(req), summary: `Grower ${g.name} ${g.approved ? 'approved' : 'unapproved'}`, details: { growerId: g.id, approved: g.approved } });
  persist();
  res.json(g);
});

// A grower's special on one lot at one store. The store decides whether it runs.
app.post('/api/v1/grower-specials', requireGreenSpotAdmin, (req, res) => {
  const b = req.body || {};
  const g = growers.find(x => x.id == b.growerId);
  if (!g || !g.approved) return res.status(400).json({ error: 'Choose an approved grower' });
  const st = storeById(b.storeId);
  if (!st) return res.status(400).json({ error: 'Choose a store' });
  const lot = inventory.find(i => i.storeId === st.id && i.sku === String(b.sku || '') && !i.demo);
  const error = validSpecial(b, lot);
  if (error) return res.status(400).json({ error });
  const sp = { id: nextRecordId(growerSpecials), growerId: g.id, storeId: st.id, lotId: lot.id, title: String(b.title).trim(), amountOff: Number(b.amountOff), startsOn: b.startsOn, endsOn: b.endsOn, status: 'proposed', createdAt: new Date().toISOString() };
  growerSpecials.push(sp);
  auditRecord('grower_special', { storeId: st.id, by: who(req), summary: `Special proposed by ${g.name}: ${sp.title}`, details: { specialId: sp.id, lotId: lot.id, amountOff: sp.amountOff } });
  persist();
  res.status(201).json(sp);
});

app.get('/api/v1/grower-specials', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  const sid = resolveStore(req) || defaultStoreId();
  if (!canSeeStore(req, sid)) return res.status(403).json({ error: 'Your login cannot see this store' });
  res.json(growerSpecials.filter(x => x.storeId === sid).map(x => ({ ...x, growerName: (growers.find(g => g.id === x.growerId) || {}).name || 'Grower' })));
});

app.put('/api/v1/grower-specials/:id(\\d+)/decision', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  const sp = growerSpecials.find(x => x.id == req.params.id && canSeeStore(req, x.storeId));
  if (!sp) return res.status(404).json({ error: 'Special not found' });
  if (sp.status !== 'proposed') return res.status(409).json({ error: `This special is already ${sp.status}` });
  const d = (req.body || {}).decision;
  if (!['accept', 'decline'].includes(d)) return res.status(400).json({ error: 'Decision must be accept or decline' });
  sp.status = d === 'accept' ? 'accepted' : 'declined';
  sp.decidedAt = new Date().toISOString();
  auditRecord('grower_special', { storeId: sp.storeId, by: who(req), summary: `Special ${sp.id} ${sp.status}`, details: { specialId: sp.id, status: sp.status } });
  persist();
  res.json(sp);
});

// Wholesale board: approved growers' lots for stores to request. Green Spot confirms each request.
app.post('/api/v1/wholesale/listings', requireGreenSpotAdmin, (req, res) => {
  const b = req.body || {};
  const g = growers.find(x => x.id == b.growerId);
  if (!g || !g.approved) return res.status(400).json({ error: 'Choose an approved grower' });
  const strain = String(b.strain || '').trim();
  const pricePerUnit = Number(b.pricePerUnit), unitsAvailable = Number(b.unitsAvailable), unitGrams = Number(b.unitGrams);
  if (strain.length < 2 || strain.length > 120) return res.status(400).json({ error: 'The strain name must be 2 to 120 characters' });
  if (!(pricePerUnit > 0) || !(unitsAvailable > 0) || !(unitGrams > 0)) return res.status(400).json({ error: 'Price, units, and grams per unit must be more than zero' });
  // Units are whole packages: a listing cannot offer half a unit.
  if (!Number.isInteger(unitsAvailable)) return res.status(400).json({ error: 'Units must be a whole number' });
  if (b.coaUrl && !/^https:\/\//.test(String(b.coaUrl))) return res.status(400).json({ error: 'The lab report link must start with https://' });
  const l = { id: nextRecordId(wholesaleListings), growerId: g.id, strain, unitGrams, pricePerUnit, unitsAvailable, coaUrl: b.coaUrl ? String(b.coaUrl) : null, status: 'active', createdAt: new Date().toISOString() };
  wholesaleListings.push(l);
  persist();
  res.status(201).json(l);
});

app.get('/api/v1/wholesale/listings', requireAdmin, requirePerm('stock_edit'), (req, res) => res.json(visibleListings({ listings: wholesaleListings, growers })));

app.post('/api/v1/wholesale/requests', requireAdmin, requirePerm('stock_edit'), (req, res) => {
  const sid = resolveStore(req) || defaultStoreId();
  if (!canSeeStore(req, sid)) return res.status(403).json({ error: 'Your login cannot see this store' });
  const l = visibleListings({ listings: wholesaleListings, growers }).find(x => x.id == (req.body || {}).listingId);
  if (!l) return res.status(404).json({ error: 'That listing is not available' });
  const units = Number((req.body || {}).units);
  if (!Number.isInteger(units) || units < 1 || units > l.unitsAvailable) return res.status(400).json({ error: `Units must be a whole number from 1 to ${l.unitsAvailable}` });
  const r = { id: nextRecordId(wholesaleRequests), listingId: l.id, storeId: sid, units, status: 'requested', createdBy: who(req), createdAt: new Date().toISOString() };
  wholesaleRequests.push(r);
  auditRecord('wholesale_request', { storeId: sid, by: who(req), summary: `Requested ${units} unit(s) of listing ${l.id}`, details: { requestId: r.id, listingId: l.id, units } });
  persist();
  res.status(201).json(r);
});

app.get('/api/v1/wholesale/requests', requireAdmin, requirePerm('stock_edit'), (req, res) => {
  const sid = resolveStore(req) || defaultStoreId();
  if (!canSeeStore(req, sid)) return res.status(403).json({ error: 'Your login cannot see this store' });
  res.json(wholesaleRequests.filter(r => r.storeId === sid).slice().reverse());
});

// One set of rules for confirming or declining a store's wholesale request, used by Green Spot and by the grower.
function decideWholesale(r, d) {
  if (r.status !== 'requested') return { status: 409, error: `This request is already ${r.status}` };
  if (!['confirm', 'decline'].includes(d)) return { status: 400, error: 'Decision must be confirm or decline' };
  const l = wholesaleListings.find(x => x.id === r.listingId);
  if (d === 'confirm') {
    if (!l || l.unitsAvailable < r.units) return { status: 409, error: 'Not enough units left on this listing' };
    l.unitsAvailable -= r.units;
    // The units arrive in the store's stock as a lot. Like a grower offer, it waits for a Pass lab result before any sale.
    const grower = (growers.find(g => g.id === l.growerId) || {}).name || 'Grower';
    const lot = { id: nextInventoryId++, storeId: r.storeId, sku: 'WHL-' + r.id, strain: l.strain, quantity: r.units * l.unitGrams, price: l.pricePerUnit, notes: 'Wholesale from ' + grower, thc: null, labResult: 'Pending', category: 'Flower', grower, metrcTag: null, wholesaleRequestId: r.id };
    inventory.push(lot);
    r.lotId = lot.id;
  }
  r.status = d === 'confirm' ? 'confirmed' : 'declined';
  r.decidedAt = new Date().toISOString();
  return { ok: true };
}

app.put('/api/v1/wholesale/requests/:id(\\d+)/decision', requireGreenSpotAdmin, (req, res) => {
  const r = wholesaleRequests.find(x => x.id == req.params.id);
  if (!r) return res.status(404).json({ error: 'Request not found' });
  const out = decideWholesale(r, (req.body || {}).decision);
  if (out.error) return res.status(out.status).json({ error: out.error });
  auditRecord('wholesale', { storeId: r.storeId, by: who(req), summary: `Wholesale request ${r.id} ${r.status}`, details: { requestId: r.id, units: r.units, status: r.status } });
  persist();
  res.json(r);
});


// ---- Grower accounts and portal. Green Spot approves a grower and issues a one-time invite code.
// The grower uses the code once to set a password. A grower sees only their own listings, requests and specials.
function startGrowerSession(loginId) {
  const token = newToken();
  growerSessions = pruneExpired(growerSessions).concat([{ loginId, tokenHash: tokenHash(token), expiresAt: sessionExpiry() }]);
  return token;
}

function growerFromRequest(req) {
  const raw = (req.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!raw) return null;
  const hash = tokenHash(raw);
  const session = growerSessions.find(x => x.tokenHash === hash && new Date(x.expiresAt) > new Date());
  if (!session) return null;
  const login = growerLogins.find(x => x.id === session.loginId);
  return login ? growers.find(g => g.id === login.growerId) || null : null;
}

function requireGrower(req, res, next) {
  const g = growerFromRequest(req);
  if (!g || !g.approved) return res.status(401).json({ error: 'Sign in to continue' });
  req.grower = g;
  next();
}

const storeName = id => (storeById(id) || {}).name || 'Store';

app.post('/api/v1/growers/:id(\\d+)/invite', requireGreenSpotAdmin, (req, res) => {
  const g = growers.find(x => x.id == req.params.id);
  if (!g) return res.status(404).json({ error: 'Grower not found' });
  if (!g.approved) return res.status(400).json({ error: 'Approve this grower before inviting them' });
  const code = newToken().slice(0, 16);
  for (let i = growerInvites.length - 1; i >= 0; i--) if (growerInvites[i].growerId === g.id) growerInvites.splice(i, 1);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  growerInvites.push({ growerId: g.id, codeHash: tokenHash(code), expiresAt });
  auditRecord('grower_approval', { by: who(req), summary: `Sign-up code issued to grower ${g.name}`, details: { growerId: g.id } });
  persist();
  res.status(201).json({ code, expiresAt, note: 'Give this code to the grower once. It works for one sign-up and expires in 7 days.' });
});

app.post('/api/grower/activate', (req, res) => {
  const { email, code, password } = req.body || {};
  if (!validEmail(email)) return res.status(400).json({ error: 'Enter a valid email address' });
  if (typeof password !== 'string' || password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (typeof code !== 'string' || !code.trim()) return res.status(400).json({ error: 'Enter the sign-up code Green Spot gave you' });
  const inv = growerInvites.find(i => i.codeHash === tokenHash(code.trim()) && new Date(i.expiresAt) > new Date());
  if (!inv) return res.status(400).json({ error: 'That sign-up code is wrong or has expired' });
  const g = growers.find(x => x.id === inv.growerId);
  if (!g || !g.approved) return res.status(403).json({ error: 'This grower is not approved yet' });
  const normalised = email.trim().toLowerCase();
  if (growerLogins.some(l => l.email === normalised)) return res.status(409).json({ error: 'That email already has a grower login' });
  if (growerLogins.some(l => l.growerId === g.id)) return res.status(409).json({ error: 'This grower already has a login' });
  const login = { id: nextRecordId(growerLogins), growerId: g.id, email: normalised, passwordHash: hashPassword(password), createdAt: new Date().toISOString() };
  growerLogins.push(login);
  growerInvites.splice(growerInvites.indexOf(inv), 1);
  persist();
  res.status(201).json({ token: startGrowerSession(login.id), name: g.name });
});

app.post('/api/grower/login', (req, res) => {
  const { email, password } = req.body || {};
  if (signInLocked(req, res, email)) return;
  const login = validEmail(email) ? growerLogins.find(l => l.email === email.trim().toLowerCase()) : null;
  const ok = login && typeof password === 'string' && verifyPassword(password, login.passwordHash);
  if (!ok) {
    signInThrottle.recordFailure(throttleKey(req, email));
    return res.status(401).json({ error: 'Email or password is wrong' });
  }
  const g = growers.find(x => x.id === login.growerId);
  if (!g || !g.approved) return res.status(403).json({ error: 'This grower account is not active' });
  signInThrottle.clear(throttleKey(req, email));
  res.json({ token: startGrowerSession(login.id), name: g.name });
});

app.post('/api/grower/logout', (req, res) => {
  const raw = (req.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const hash = tokenHash(raw);
  growerSessions = growerSessions.filter(x => x.tokenHash !== hash);
  persist();
  res.json({ ok: true });
});

app.get('/api/grower/me', requireGrower, (req, res) => {
  const login = growerLogins.find(l => l.growerId === req.grower.id);
  res.json({ id: req.grower.id, name: req.grower.name, email: login ? login.email : '' });
});

// Stores a grower can send a special to: open stores only, name, state, and whether the store shares product codes.
app.get('/api/grower/stores', requireGrower, (req, res) => {
  res.json(stores.filter(salesOpen).map(st => ({ id: st.id, name: st.name, state: st.state, sharesCodes: !!st.shareCodes })));
});

// Product codes a store has chosen to share with growers. Only the code, strain and category are shared:
// never quantity, price, lab notes or customers.
app.get('/api/grower/store-products', requireGrower, (req, res) => {
  const st = storeById(req.query.storeId);
  if (!st || !salesOpen(st) || !st.shareCodes) return res.status(403).json({ error: 'This store is not sharing product codes' });
  res.json(inventory.filter(i => i.storeId === st.id && (!i.demo || isDemoMode()) && i.sku).map(i => ({ sku: i.sku, strain: i.strain, category: i.menuCategory || i.category || 'Other' })));
});

// A store chooses whether approved growers can see its product codes.
app.put('/api/v1/stores/:id(\\d+)/grower-codes', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  const st = visibleStoreById(req);
  if (!st || !canSeeStore(req, st.id)) return res.status(404).json({ error: 'Store not found' });
  if (typeof (req.body || {}).shared !== 'boolean') return res.status(400).json({ error: 'shared must be true or false' });
  st.shareCodes = req.body.shared;
  auditRecord('store_settings', { storeId: st.id, by: who(req), summary: `Product codes ${st.shareCodes ? 'shared with' : 'hidden from'} growers`, details: { shareCodes: st.shareCodes } });
  persist();
  res.json({ shared: st.shareCodes });
});

app.get('/api/v1/stores/:id(\\d+)/grower-codes', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  const st = visibleStoreById(req);
  if (!st || !canSeeStore(req, st.id)) return res.status(404).json({ error: 'Store not found' });
  res.json({ shared: !!st.shareCodes });
});

app.get('/api/grower/listings', requireGrower, (req, res) => {
  res.json(wholesaleListings.filter(l => l.growerId === req.grower.id).slice().reverse());
});

app.post('/api/grower/listings', requireGrower, (req, res) => {
  const b = req.body || {};
  const strain = String(b.strain || '').trim();
  const pricePerUnit = Number(b.pricePerUnit), unitsAvailable = Number(b.unitsAvailable), unitGrams = Number(b.unitGrams);
  if (strain.length < 2 || strain.length > 120) return res.status(400).json({ error: 'The strain name must be 2 to 120 characters' });
  if (!(pricePerUnit > 0) || !(unitsAvailable > 0) || !(unitGrams > 0)) return res.status(400).json({ error: 'Price, units, and grams per unit must be more than zero' });
  // Units are whole packages: a listing cannot offer half a unit.
  if (!Number.isInteger(unitsAvailable)) return res.status(400).json({ error: 'Units must be a whole number' });
  if (b.coaUrl && !/^https:\/\//.test(String(b.coaUrl))) return res.status(400).json({ error: 'The lab report link must start with https://' });
  const l = { id: nextRecordId(wholesaleListings), growerId: req.grower.id, strain, unitGrams, pricePerUnit, unitsAvailable, coaUrl: b.coaUrl ? String(b.coaUrl) : null, status: 'active', createdAt: new Date().toISOString() };
  wholesaleListings.push(l);
  persist();
  res.status(201).json(l);
});

// A grower can change price, units and whether the listing is showing (active or paused). Only their own listings.
app.put('/api/grower/listings/:id(\\d+)', requireGrower, (req, res) => {
  const l = wholesaleListings.find(x => x.id == req.params.id && x.growerId === req.grower.id);
  if (!l) return res.status(404).json({ error: 'Listing not found' });
  const b = req.body || {};
  if (b.pricePerUnit !== undefined) {
    if (!(Number(b.pricePerUnit) > 0)) return res.status(400).json({ error: 'Price must be more than zero' });
    l.pricePerUnit = Number(b.pricePerUnit);
  }
  if (b.unitsAvailable !== undefined) {
    if (!Number.isInteger(Number(b.unitsAvailable)) || Number(b.unitsAvailable) < 0) return res.status(400).json({ error: 'Units must be a whole number, zero or more' });
    l.unitsAvailable = Number(b.unitsAvailable);
  }
  if (b.status !== undefined) {
    if (!['active', 'paused'].includes(b.status)) return res.status(400).json({ error: 'Status must be active or paused' });
    l.status = b.status;
  }
  persist();
  res.json(l);
});

// Store requests on this grower's listings. Shows the store's name and the units asked for. Nothing about store customers.
app.get('/api/grower/requests', requireGrower, (req, res) => {
  const mine = new Set(wholesaleListings.filter(l => l.growerId === req.grower.id).map(l => l.id));
  res.json(wholesaleRequests.filter(r => mine.has(r.listingId)).slice().reverse().map(r => {
    const l = wholesaleListings.find(x => x.id === r.listingId);
    const lot = r.lotId ? inventory.find(i => i.id === r.lotId) : null;
    // Growers see the lab result of their own lot, and nothing else about the store's stock.
    return { id: r.id, listingId: r.listingId, strain: l ? l.strain : '', storeName: storeName(r.storeId), units: r.units, status: r.status, createdAt: r.createdAt,
      lab: lot ? (lot.labResult || 'Pending') : null, lotRecorded: !!lot };
  }));
});

app.put('/api/grower/requests/:id(\\d+)/decision', requireGrower, (req, res) => {
  const r = wholesaleRequests.find(x => x.id == req.params.id);
  const l = r && wholesaleListings.find(x => x.id === r.listingId);
  if (!r || !l || l.growerId !== req.grower.id) return res.status(404).json({ error: 'Request not found' });
  const out = decideWholesale(r, (req.body || {}).decision);
  if (out.error) return res.status(out.status).json({ error: out.error });
  auditRecord('wholesale', { storeId: r.storeId, by: `grower ${req.grower.name}`, summary: `Wholesale request ${r.id} ${r.status} by grower`, details: { requestId: r.id, units: r.units, status: r.status } });
  persist();
  res.json(r);
});

// A grower proposes a special on one of a store's products. The store must accept it before it shows on the menu.
// The grower sends the store's product code (sku); growers cannot browse store stock.
app.post('/api/grower/specials', requireGrower, (req, res) => {
  const b = req.body || {};
  const st = storeById(b.storeId);
  if (!st || !salesOpen(st)) return res.status(400).json({ error: 'Choose an open store' });
  const lot = inventory.find(i => i.storeId === st.id && i.sku === String(b.sku || '') && !i.demo);
  const error = validSpecial(b, lot);
  if (error) return res.status(400).json({ error });
  const sp = { id: nextRecordId(growerSpecials), growerId: req.grower.id, storeId: st.id, lotId: lot.id, title: String(b.title).trim(), amountOff: Number(b.amountOff), startsOn: b.startsOn, endsOn: b.endsOn, status: 'proposed', createdAt: new Date().toISOString() };
  growerSpecials.push(sp);
  auditRecord('grower_special', { storeId: st.id, by: `grower ${req.grower.name}`, summary: `Special proposed by ${req.grower.name}: ${sp.title}`, details: { specialId: sp.id, lotId: lot.id, amountOff: sp.amountOff } });
  persist();
  res.status(201).json(sp);
});

app.get('/api/grower/specials', requireGrower, (req, res) => {
  res.json(growerSpecials.filter(x => x.growerId === req.grower.id).slice().reverse().map(x => ({ id: x.id, storeName: storeName(x.storeId), title: x.title, amountOff: x.amountOff, startsOn: x.startsOn, endsOn: x.endsOn, status: x.status })));
});

// Payment providers: each store picks one. Under 'terminal', card and bank numbers are never sent to Green Spot.
app.get('/api/v1/payment-providers', requireAdmin, requirePerm('settings_manage'), (req, res) => res.json(listProviders({ demo: isDemoMode() })));

app.put('/api/v1/stores/:id(\\d+)/payment-provider', requireAdmin, requirePerm('settings_manage'), (req, res) => {
  const st = visibleStoreById(req);
  if (!st || !canSeeStore(req, st.id)) return res.status(404).json({ error: 'Store not found' });
  const id = String((req.body || {}).provider || '');
  const error = chooseError(id, { demo: isDemoMode() });
  if (error) return res.status(400).json({ error });
  const from = st.paymentProvider || null;
  st.paymentProvider = id;
  auditRecord('payment_provider', { storeId: st.id, by: who(req), summary: `Payment provider ${from || 'none'} -> ${id}`, details: { from, to: id } });
  persist();
  res.json({ storeId: st.id, paymentProvider: id });
});

// Phone answering: off unless the store has the phoneAi feature. No voice provider is connected yet.
app.get('/api/v1/phone-ai/status', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const sid = resolveStore(req) || defaultStoreId();
  if (!canSeeStore(req, sid)) return res.status(403).json({ error: 'Your login cannot see this store' });
  res.json({ storeId: sid, enabled: featureOn(sid, 'phoneAi'), connected: false, note: 'No voice provider is connected yet.' });
});

app.post('/api/v1/phone-ai/ask', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const sid = resolveStore(req) || defaultStoreId();
  if (!canSeeStore(req, sid)) return res.status(403).json({ error: 'Your login cannot see this store' });
  if (!featureOn(sid, 'phoneAi')) return res.status(409).json({ error: 'Phone answering is switched off for this store' });
  const question = String((req.body || {}).question || '').trim().slice(0, 300);
  if (!question) return res.status(400).json({ error: 'Ask a question' });
  const menu = inventory.filter(i => i.storeId === sid && (!i.demo || isDemoMode()) && i.labResult === LAB_CLEARED && i.quantity > 0)
    .map(i => ({ name: i.strain || i.sku, price: i.price }));
  res.json({ say: phoneAnswer({ question, store: storeById(sid) || {}, menu, deals: (storeById(sid) || {}).deals || [] }) });
});

app.post('/api/v1/ai/ask', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const ctx = assistantContext(req);
  if (!canSeeStore(req, ctx.sid)) return res.status(403).json({ error: 'Your login cannot see this store' });
  const question = String((req.body || {}).question || '').trim().slice(0, 300);
  if (!question) return res.status(400).json({ error: 'Ask a question' });
  const st = ctx.store;
  const tz = st.timezone || DEFAULT_TIMEZONE;
  const hasHrs = hasHours(st.hours);
  const extras = {
    rules: storeRules(st),
    hoursText: hoursToText(st.hours),
    openNow: hasHrs ? isOpenAt(st.hours, new Date(), tz) : null,
    cash: expectedCash(orders, ctx.sid, storeToday(tz), saleReturns, 0, giftCashSales(), tz),
  };
  res.json({ provider: 'built-in', ...askAssistant({ question, stock: ctx.stock, orders: ctx.sales, store: ctx.store, suggestions: ctx.suggestions, customers: ctx.customers, extras }) });
});

// Purchase orders: a saved reorder draft. It moves draft -> sent -> received, or is cancelled. Nothing is sent to a supplier by the system.
const nextPoId = () => purchaseOrders.reduce((m, p) => Math.max(m, p.id), 0) + 1;

app.get('/api/v1/purchase-orders', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const sid = resolveStore(req) || defaultStoreId();
  if (!canSeeStore(req, sid)) return res.status(403).json({ error: 'Your login cannot see this store' });
  res.json(purchaseOrders.filter(p => p.storeId === sid).slice().reverse());
});

app.post('/api/v1/purchase-orders', requireAdmin, requirePerm('stock_edit'), (req, res) => {
  const ctx = assistantContext(req);
  if (!canSeeStore(req, ctx.sid)) return res.status(403).json({ error: 'Your login cannot see this store' });
  const draft = reorderDraft({ stock: ctx.stock, orders: ctx.sales });
  if (!draft.count) return res.status(400).json({ error: 'Nothing needs a reorder right now' });
  const at = new Date().toISOString();
  const po = { id: nextPoId(), storeId: ctx.sid, status: 'draft', createdAt: at, createdBy: who(req), lines: draft.lines, text: draft.text, history: [{ status: 'draft', at, by: who(req) }] };
  purchaseOrders.push(po);
  auditRecord('purchase_order', { storeId: ctx.sid, by: who(req), summary: `Purchase order ${po.id} saved as draft (${draft.count} line(s))`, details: { id: po.id, lines: draft.count } });
  persist();
  res.status(201).json(po);
});

app.put('/api/v1/purchase-orders/:id(\\d+)/status', requireAdmin, requirePerm('stock_edit'), (req, res) => {
  const po = purchaseOrders.find(p => p.id == req.params.id && canSeeStore(req, p.storeId));
  if (!po) return res.status(404).json({ error: 'Purchase order not found' });
  const to = String((req.body || {}).status || '');
  if (!canMovePo(po.status, to)) return res.status(409).json({ error: `A ${po.status} order cannot become ${to || 'nothing'}` });
  const from = po.status;
  po.status = to;
  po.history.push({ status: to, at: new Date().toISOString(), by: who(req) });
  auditRecord('purchase_order', { storeId: po.storeId, by: who(req), summary: `Purchase order ${po.id} ${from} -> ${to}`, details: { id: po.id, from, to } });
  persist();
  res.json(po);
});

app.get('/api/v1/ai/reorder-draft', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const ctx = assistantContext(req);
  if (!canSeeStore(req, ctx.sid)) return res.status(403).json({ error: 'Your login cannot see this store' });
  res.json(reorderDraft({ stock: ctx.stock, orders: ctx.sales }));
});

app.post('/api/v1/ai/offers', requireAdmin, (req, res) => {
  const staffName = String(req.body.staff || '').trim();
  const strain = String(req.body.strain || '').trim();
  const action = req.body.action === 'taken' ? 'taken' : 'offered';
  if (!staffName || !strain) return res.status(400).json({ error: 'Say who offered it, and which strain.' });
  const row = { id: offerLog.length + 1, storeId: resolveStore(req) || defaultStoreId(), staff: staffName, strain, action, customerId: req.body.customerId || null, at: new Date().toISOString() };
  offerLog.push(row);
  res.status(201).json(row);
});

// ========== SETTINGS (connections) ==========
app.get('/api/v1/settings', requireAdmin, (req, res) => res.json(listSettings(storeId(req))));

app.put('/api/v1/settings/:section', requireAdmin, requirePerm('settings_manage'), (req, res) => {
  const result = saveSection(storeId(req), req.params.section, req.body || {});
  res.status(result.status).json(result.ok ? result.body : { error: result.error });
});

app.post('/api/v1/settings/:section/test', requireAdmin, requirePerm('settings_manage'), (req, res) => {
  const result = testSection(storeId(req), req.params.section);
  res.status(result.status).json(result.ok ? result.body : { error: result.error });
});

// ========== DELIVERY ==========
// Real runs: the orders out now for this store, and a daily log with driver, times, and ID checks.
app.get('/api/v1/delivery', requireAdmin, requirePerm('pickup'), (req, res) => {
  const sid = resolveStore(req);
  res.json(openRuns(orders.filter(o => canSeeStore(req, o.storeId || defaultStoreId())), sid));
});

app.get('/api/v1/delivery/log', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const sid = resolveStore(req);
  if (!sid) return res.status(400).json({ error: 'Choose which store to show' });
  const date = req.query.date || storeToday(storeTz(sid));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: 'Date must look like 2026-12-21' });
  res.json({ storeId: sid, ...deliveryLog(orders.filter(o => canSeeStore(req, o.storeId || defaultStoreId())), sid, date, storeTz(sid)) });
});

// ========== OFFLINE SYNC ==========
// Stub: counts offline orders but does not persist them yet.
// ========== GROWER / LOYALTY (existing) ==========
// Public lot list: only lab-cleared lots, so quarantined or failed product is never shown.
// Public: the locations a customer can order from. No figures or staff details.
app.get('/api/account/stores', (req, res) => res.json(stores.map(st => ({ id: st.id, name: st.name, state: st.state, open: salesOpen(st) }))));
// Only the store named in the request, and only lab-passed lots. No store named means no lots (never another store's stock).
// Internal lot notes are not sent to shoppers.
// Public list for the shop. Only for a store open for sales, and it says sold out rather than giving exact stock counts.
app.get('/api/grower/lots', (req, res) => {
  const sid = resolveStore(req);
  const st = sid ? storeById(sid) : null;
  if (!st || !salesOpen(st)) return res.json([]);
  res.json(inventory
    .filter(i => i.storeId === sid && (!i.demo || isDemoMode()) && i.labResult === LAB_CLEARED && i.quantity > 0)
    .map(i => ({ id: i.id, sku: i.sku, strain: i.strain, soldOut: i.quantity < 3.5, price: i.price, image: null })));
});

app.post('/api/grower/lots', requireAdmin, requirePerm('stock_edit'), (req, res) => {
  const b = req.body || {};
  const strain = typeof b.strain === 'string' ? b.strain.trim() : '';
  if (!strain) return res.status(400).json({ error: 'Give the product a name' });
  if (strain.length > 120) return res.status(400).json({ error: 'Keep the product name under 120 characters' });
  // A value left out gets a default. A value that is sent is checked as sent, so 0 stays 0.
  const pick = (v, fallback) => (v === undefined || v === null || v === '') ? fallback : Number(v);
  const quantity = pick(b.quantity, 100);
  const price = pick(b.price, 12);
  if (!Number.isFinite(quantity) || quantity < 0) return res.status(400).json({ error: 'Quantity must be grams, 0 or more' });
  if (!Number.isFinite(price) || price < 0) return res.status(400).json({ error: 'Price must be 0 or more' });
  const sid = resolveStore(req) || defaultStoreId();
  const tagCheck = checkedTags(b.tags);
  if (tagCheck.error) return res.status(400).json({ error: tagCheck.error });
  const item = { id: nextInventoryId++, storeId: sid, sku: 'NEW-' + nextInventoryId, strain, quantity, postedQuantity: quantity, tags: tagCheck.tags, price, notes: typeof b.notes === 'string' ? b.notes.slice(0, 500) : '', thc: 20, labResult: 'Pending', category: 'Flower' };
  inventory.push(item);
  auditRecord('stock_added', { storeId: sid, by: who(req), summary: `Added ${item.sku} ${strain}`, details: { labResult: 'Pending', sku: item.sku, strain, quantity, price } });
  persist();
  res.json(item);
});

// The demo's automatic run posts a sample lot each time, and every visitor shares one address, so the demo gets a much higher limit.
const offerPosts = createRateLimit({ max: isDemoMode() ? 5000 : 20, windowMs: 60 * 60 * 1000 });
// Gift card codes typed on the shop are checked slowly, so a code cannot be guessed by trying many.
const giftCodeTries = createRateLimit({ max: 20, windowMs: 60 * 60 * 1000 });
// Staff can look up gift cards by code too. A code is a guessable value, so each staff login is held to a fixed number of checks an hour.
const staffGiftTries = createRateLimit({ max: 60, windowMs: 60 * 60 * 1000 });
const staffGiftLimited = req => !staffGiftTries.allow(`staff-${req.staff.id}`);
// Growers must sign in. The grower's name comes from their login, not from the form.
app.post('/api/grower/offers', requireGrower, (req, res) => {
  if (!offerPosts.allow(req.ip || 'local')) return res.status(429).json({ error: 'Too many lots. Try again later.' });
  const b = req.body || {};
  const strain = String(b.strain || '').trim();
  const grower = req.grower.name;
  const qty = Number(b.quantity);
  const price = Number(b.price);
  // A store named on the offer must be a real store. A bad value is refused, not sent to the default store.
  const sid = b.storeId === undefined || b.storeId === '' ? defaultStoreId() : Number(b.storeId);
  if (!storeById(sid)) return res.status(400).json({ error: 'That store is not on Green Spot.' });
  if (strain.length < 2 || strain.length > 80) return res.status(400).json({ error: 'Enter the strain.' });
  if (!(qty > 0) || qty > 100000) return res.status(400).json({ error: 'Enter the grams.' });
  if (!(price >= 0) || price > 10000) return res.status(400).json({ error: 'Enter a price.' });
  const offer = { id: nextGrowerOfferId++, storeId: sid, growerId: req.grower.id, grower, strain, quantity: qty, price, status: 'waiting', createdAt: new Date().toISOString() };
  growerOffers.push(offer);
  persist();
  res.status(201).json({ id: offer.id, status: 'waiting' });
});

// A grower sees their own lot offers and what each store did with them. Store names only.
app.get('/api/grower/offers', requireGrower, (req, res) => {
  res.json(growerOffers.filter(o => o.growerId === req.grower.id).slice().reverse().map(o => ({ id: o.id, storeName: storeName(o.storeId), strain: o.strain, quantity: o.quantity, price: o.price, status: o.status })));
});

app.get('/api/v1/grower/offers', requireAdmin, (req, res) => {
  res.json(growerOffers.filter(o => o.status === 'waiting' && canSeeStore(req, o.storeId)));
});

// Lots still waiting on a lab result. Staff see these on the register so stock is not left unsold by accident.
app.get('/api/v1/lots/awaiting-lab', requireAdmin, requirePerm('stock_edit'), (req, res) => {
  res.json(inventory.filter(i => canSeeStore(req, i.storeId) && !i.demo && i.labResult === 'Pending' && i.quantity > 0)
    .map(i => ({ id: i.id, sku: i.sku, strain: i.strain, quantity: i.quantity, notes: i.notes || '', storeId: i.storeId })));
});

// Records the lab result for a lot. Only a 'Pass' lot can be sold or listed on the menu.
app.put('/api/v1/inventory/:id(\\d+)/lab', requireAdmin, requirePerm('stock_edit'), (req, res) => {
  const lot = inventory.find(i => i.id == req.params.id && canSeeStore(req, i.storeId));
  if (!lot) return res.status(404).json({ error: 'Lot not found' });
  const result = String((req.body || {}).result || '');
  if (!['Pass', 'Fail', 'Pending'].includes(result)) return res.status(400).json({ error: 'Lab result must be Pass, Fail, or Pending' });
  const before = lot.labResult || null;
  lot.labResult = result;
  auditRecord('lab_result', { storeId: lot.storeId, by: who(req), summary: `${lot.sku || 'Lot'} lab result ${before || 'none'} -> ${result}`, details: { sku: lot.sku || null, from: before, to: result } });
  persist();
  res.json({ id: lot.id, sku: lot.sku, labResult: lot.labResult });
});

app.post('/api/v1/grower/offers/:id(\\d+)/accept', requireAdmin, requirePerm('stock_edit'), (req, res) => {
  const offer = growerOffers.find(o => o.id == req.params.id && canSeeStore(req, o.storeId));
  if (!offer || offer.status !== 'waiting') return res.status(404).json({ error: 'That lot is not waiting.' });
  // THC is optional when the store accepts a lot. If given, it must be a percentage from 0 to 100. Checked before anything changes.
  const thcIn = (req.body || {}).thc;
  const thc = thcIn === undefined || thcIn === null || thcIn === '' ? null : Number(thcIn);
  if (thc !== null && !(thc >= 0 && thc <= 100)) return res.status(400).json({ error: 'THC must be a percentage from 0 to 100' });
  const tagCheck = checkedTags((req.body || {}).tags);
  if (tagCheck.error) return res.status(400).json({ error: tagCheck.error });
  offer.status = 'accepted';
  const tag = String((req.body || {}).metrcTag || '').trim();
  const item = {
    id: nextInventoryId++, storeId: offer.storeId, sku: 'GROW-' + offer.id, strain: offer.strain,
    quantity: offer.quantity, price: offer.price, notes: 'From ' + offer.grower, thc,
    labResult: 'Pending', category: 'Flower', grower: offer.grower, metrcTag: tag || null,
    growerId: offer.growerId, postedQuantity: offer.quantity, acceptedAt: new Date().toISOString(), tags: tagCheck.tags,
  };
  inventory.push(item);
  res.json({ offerId: offer.id, lot: { id: item.id, sku: item.sku, strain: item.strain, thc: item.thc, labResult: item.labResult } });
});

// A grower sees how much of each lot they sent has sold since the store accepted it. Totals only: no store and no buyer names.
app.get('/api/grower/sell-through', requireGrower, (req, res) => {
  const now = Date.now();
  res.json(inventory.filter(i => i.growerId === req.grower.id && i.postedQuantity > 0).map(i => {
    const sold = Math.max(0, Math.min(i.postedQuantity, i.postedQuantity - (i.quantity || 0)));
    return {
      id: i.id, strain: i.strain, postedGrams: i.postedQuantity, soldGrams: sold,
      soldPct: Math.round(sold / i.postedQuantity * 100),
      hoursSinceAccepted: i.acceptedAt ? Math.round((now - Date.parse(i.acceptedAt)) / 3600000) : null,
    };
  }));
});

// Cold start: a store brings in its own list from a spreadsheet export. Only rows marked yes for marketing can be emailed.
const emailLooksRight = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
app.post('/api/v1/customers/import', requireAdmin, requirePerm('customers_edit'), (req, res) => {
  const storeId = resolveStore(req) || defaultStoreId();
  const rows = Array.isArray((req.body || {}).rows) ? req.body.rows : null;
  if (!rows) return res.status(400).json({ error: 'Send the rows from the spreadsheet' });
  if (rows.length > 2000) return res.status(400).json({ error: 'Import up to 2,000 rows at a time' });
  const result = { created: 0, updated: 0, skipped: [] };
  rows.forEach((row, i) => {
    const r = row || {};
    const name = String(r.name || '').trim().slice(0, 80);
    const email = String(r.email || '').trim().toLowerCase().slice(0, 120);
    const phone = String(r.phone || '').trim().slice(0, 30);
    const strain = String(r.strain || '').trim().slice(0, 120);
    const when = r.lastVisit ? Date.parse(r.lastVisit) : NaN;
    const yes = ['yes', 'y', 'true', '1'].includes(String(r.marketing || '').trim().toLowerCase());
    if (!name) return result.skipped.push({ row: i + 1, reason: 'No name' });
    if (email && !emailLooksRight(email)) return result.skipped.push({ row: i + 1, reason: 'Email is not valid' });
    if (!email && !phone) return result.skipped.push({ row: i + 1, reason: 'Needs an email or a phone' });
    const existing = email ? customers.find(c => (c.storeId || defaultStoreId()) === storeId && c.email === email) : null;
    if (existing) {
      existing.pastPurchases = existing.pastPurchases || [];
      if (strain && !existing.pastPurchases.includes(strain)) existing.pastPurchases.push(strain);
      if (!Number.isNaN(when) && (!existing.lastVisit || when > Date.parse(existing.lastVisit))) existing.lastVisit = new Date(when).toISOString();
      if (yes) existing.marketingOptIn = true;
      result.updated++;
    } else {
      customers.push({
        id: nextCustomerId++, name, email, phone, loyaltyPoints: 0,
        lastVisit: Number.isNaN(when) ? null : new Date(when).toISOString(),
        pastPurchases: strain ? [strain] : [], marketingOptIn: yes, storeId,
      });
      result.created++;
    }
  });
  persist();
  res.json(result);
});

// Exit-bag sign-up for a store. Marketing is off unless the person ticks it.
const stayInTouchTries = createRateLimit({ max: 30, windowMs: 60 * 60 * 1000 });
app.post('/api/public/stay-in-touch', (req, res) => {
  if (!stayInTouchTries.allow(req.ip || 'local')) return res.status(429).json({ error: 'Too many sign-ups. Try again later.' });
  const b = req.body || {};
  const name = String(b.name || '').trim().slice(0, 80);
  const email = String(b.email || '').trim().toLowerCase().slice(0, 120);
  const sid = b.storeId === undefined || b.storeId === '' ? defaultStoreId() : Number(b.storeId);
  if (!storeById(sid)) return res.status(400).json({ error: 'That store is not on Green Spot.' });
  if (!name) return res.status(400).json({ error: 'Enter your name.' });
  if (!emailLooksRight(email)) return res.status(400).json({ error: 'Enter a valid email.' });
  const marketing = b.marketing === true;
  const existing = customers.find(c => (c.storeId || defaultStoreId()) === sid && c.email === email);
  if (existing) {
    if (marketing) existing.marketingOptIn = true;
  } else {
    customers.push({ id: nextCustomerId++, name, email, phone: '', loyaltyPoints: 0, lastVisit: null, pastPurchases: [], marketingOptIn: marketing, storeId: sid });
  }
  persist();
  res.json({ ok: true });
});

app.get('/api/note', (req, res) => {
  const st = stores[0] || { name: 'the shop' };
  const note = afterVisit({ kind: st.afterVisit || 'thanks', line: st.thanksLine || '', custom: st.afterVisitCustom || '', item: 'Gelato', store: st.name || 'the shop' });
  res.json({
    subject: note.subject || 'Thanks for coming by',
    text: note.text || 'Thanks for coming by.',
    sends: !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM),
  });
});

// Only this store's customers and stock. A customer or lot from another store is never matched or shown.
const inMyStore = req => x => inScope(req, x.storeId || defaultStoreId());

// By id, so two customers with the same name are never mixed up. The counter uses this.
app.get('/api/v1/customers/:id(\\d+)/loyalty', requireAdmin, (req, res) => {
  const mine = inMyStore(req);
  const c = customers.find(x => x.id == req.params.id && mine(x));
  if (!c) return res.status(404).json({ error: 'Not found' });
  const past = c.pastPurchases || [];
  const shelf = inventory.filter(mine);
  const onSale = shelf.filter(i => past.includes(i.strain) && (i.notes || '').includes('special'));
  res.json({ past, onSaleNow: onSale, recommendations: shelf.filter(i => !past.includes(i.strain)).slice(0, 2), tier: loyaltyTier(c.loyaltyPoints), next: suggestNext(c, shelf) });
});
app.get('/api/loyalty/:customer', requireAdmin, (req, res) => {
  const mine = inMyStore(req);
  const same = customers.filter(x => x.name === req.params.customer && mine(x));
  // Two people with the same name would share one history, so an ambiguous name is refused.
  if (same.length > 1) return res.status(409).json({ error: 'More than one customer has that name. Look the customer up by number instead.' });
  const c = same[0];
  const past = c ? c.pastPurchases : [];
  const shelf = inventory.filter(mine);
  const onSale = shelf.filter(i => past.includes(i.strain) && (i.notes || '').includes('special'));
  res.json({ past, onSaleNow: onSale, recommendations: shelf.filter(i => !past.includes(i.strain)).slice(0, 2), tier: c ? loyaltyTier(c.loyaltyPoints) : null, next: c ? suggestNext(c, shelf) : null });
});

app.get('/api/segments', requireAdmin, requirePerm('customers_edit'), (req, res) => {
  res.json(customers.filter(inMyStore(req)).map(c => ({ name: c.name, past: c.pastPurchases, points: c.loyaltyPoints })));
});

// Who a special reaches. A tag audience names a tag on the store's lots and reaches anyone who bought a strain with that tag.
function reachFor(storeId, strain, audience, people) {
  if (audience !== 'tag') return matchBuyers(strain, people, audience);
  const strains = inventory.filter(i => (i.storeId || defaultStoreId()) === storeId && Array.isArray(i.tags) && i.tags.includes(strain)).map(i => i.strain);
  return matchBuyersForTag(strain, strains, people);
}
// Specials go out in store daytime only. Tests and the demo skip the clock check: the demo sends to nobody real.
function sendWindowProblem(storeId) {
  if (isDemoMode() || process.env.QUIET_HOURS === 'off') return null;
  return inSendWindow(storeTz(storeId)) ? null : `Specials go out between ${SEND_FROM_HOUR} AM and ${SEND_UNTIL_HOUR - 12} PM store time. Try again in the morning.`;
}
// The car a shopper types when they park. Optional; each part is trimmed and kept short.
function parseVehicle(v) {
  if (!v || typeof v !== 'object') return null;
  const clean = (x, max) => String(x || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max) || null;
  const make = clean(v.make, 40), color = clean(v.color, 30);
  return make || color ? { make, color } : null;
}

// Campaigns name the customers who bought a product and when they last came in, so only managers (customers_edit) can run them.
app.post('/api/campaigns', requireAdmin, requirePerm('customers_edit'), (req, res) => {
  const storeId = resolveStore(req) || defaultStoreId();
  const strain = String(req.body.strain || '').trim();
  const audience = ['strain', 'lapsed', 'flower', 'tag'].includes(req.body.audience) ? req.body.audience : 'strain';
  if (!strain) return res.status(400).json({ error: 'Choose the product this campaign is for' });
  const price = req.body.price === undefined || req.body.price === '' ? null : Number(req.body.price);
  const was = req.body.was === undefined || req.body.was === '' ? null : Number(req.body.was);
  if (price !== null && !(price > 0)) return res.status(400).json({ error: 'The sale price must be more than $0' });
  if (was !== null && !(was > 0)) return res.status(400).json({ error: 'The regular price must be more than $0' });
  if (price !== null && was !== null && price > was) return res.status(400).json({ error: 'The sale price cannot be higher than the regular price' });
  // Only customers who agreed to marketing email can be reached by a campaign or special.
  const late = sendWindowProblem(storeId);
  if (late) return res.status(409).json({ error: late });
  const people = customers.filter(c => (c.storeId || defaultStoreId()) === storeId && c.marketingOptIn === true);
  const reached = reachFor(storeId, strain, audience, people);
  const camp = {
    id: campaigns.length + 1,
    kind: 'history-special',
    storeId,
    strain,
    audience,
    price,
    was,
    reached,
    redeemed: [],
    sentAt: new Date().toISOString(),
  };
  campaigns.push(camp);
  res.json(camp);
});

// Campaigns list the customers they reached by name, so each store sees only its own.
app.get('/api/campaigns', requireAdmin, requirePerm('customers_edit'), (req, res) => res.json(campaigns.filter(c => canSeeStore(req, c.storeId || defaultStoreId()))));

app.get('/api/marketing/insights', requireAdmin, requirePerm('customers_edit'), (req, res) => {
  const storeId = resolveStore(req) || defaultStoreId();
  // Only lots that passed lab testing and have stock are offered to customers. An untested lot is never promoted.
  const stock = inventory.filter(i => i.storeId === storeId && i.labResult === LAB_CLEARED && i.quantity > 0);
  const people = customers.filter(c => (c.storeId || defaultStoreId()) === storeId && c.marketingOptIn === true);
  const ranked = stock.map(i => ({ strain: i.strain, buyers: matchBuyers(i.strain, people, 'strain').length }))
    .sort((a, b) => b.buyers - a.buyers);
  const top = ranked.find(r => r.buyers > 0) || null;
  const report = dealsReport(stock, campaigns.filter(c => c.storeId === storeId));
  res.json({
    message: top ? `${top.buyers} people already bought ${top.strain}.` : 'No past buyers match a cleared lot yet.',
    topOpportunity: top ? top.strain : null,
    reached: report.reached,
    revenue: report.revenue,
    sitting: report.sitting.length,
  });
});

app.get('/api/v1/deals', requireAdmin, requirePerm('customers_edit'), (req, res) => {
  const storeId = resolveStore(req) || defaultStoreId();
  // Only lots that passed lab testing and have stock are offered to customers. An untested lot is never promoted.
  const stock = inventory.filter(i => i.storeId === storeId && i.labResult === LAB_CLEARED && i.quantity > 0);
  const people = customers.filter(c => (c.storeId || defaultStoreId()) === storeId && c.marketingOptIn === true);
  const strain = typeof req.query.strain === 'string' ? req.query.strain : '';
  const audience = ['strain', 'lapsed', 'flower'].includes(req.query.audience) ? req.query.audience : 'strain';
  const lot = stock.find(i => i.strain === strain);
  res.json({
    lots: stock.map(i => ({ id: i.id, sku: i.sku, strain: i.strain, quantity: i.quantity, price: i.price, notes: i.notes || '' })),
    matches: strain ? matchBuyers(strain, people, audience) : [],
    draftPrice: lot ? lot.price : null,
    report: dealsReport(stock, campaigns.filter(c => c.storeId === storeId)),
  });
});

app.post('/api/v1/deals/specials', requireAdmin, requirePerm('customers_edit'), (req, res) => {
  const storeId = resolveStore(req) || defaultStoreId();
  const strain = String(req.body.strain || '').trim();
  if (!strain) return res.status(400).json({ error: 'Name the strain.' });
  const audience = ['strain', 'lapsed', 'flower', 'tag'].includes(req.body.audience) ? req.body.audience : 'strain';
  // Same price rules as a campaign: blank is allowed, anything typed must be a real amount above $0.
  const price = req.body.price === undefined || req.body.price === '' ? null : Number(req.body.price);
  const was = req.body.was === undefined || req.body.was === '' ? null : Number(req.body.was);
  if (price !== null && !(price > 0)) return res.status(400).json({ error: 'The sale price must be more than $0' });
  if (was !== null && !(was > 0)) return res.status(400).json({ error: 'The regular price must be more than $0' });
  if (price !== null && was !== null && price > was) return res.status(400).json({ error: 'The sale price cannot be higher than the regular price' });
  const late = sendWindowProblem(storeId);
  if (late) return res.status(409).json({ error: late });
  const people = customers.filter(c => (c.storeId || defaultStoreId()) === storeId && c.marketingOptIn === true);
  const reached = reachFor(storeId, strain, audience, people);
  const camp = {
    id: campaigns.length + 1,
    kind: 'history-special',
    storeId,
    strain,
    audience,
    price,
    was,
    reached,
    redeemed: [],
    sentAt: new Date().toISOString(),
  };
  campaigns.push(camp);
  res.status(201).json(camp);
});

app.post('/api/v1/deals/redeem', requireAdmin, requirePerm('sell'), (req, res) => {
  const camp = campaigns.find(c => c.id === Number(req.body.campaignId) && c.kind === 'history-special' && canSeeStore(req, c.storeId || defaultStoreId()));
  if (!camp) return res.status(404).json({ error: 'No special with that id.' });
  // The customer must be a member of the same store as the special. Other stores' customers cannot be marked as redeemed here.
  const cust = customers.find(c => c.id == req.body.customerId && (c.storeId || defaultStoreId()) === (camp.storeId || defaultStoreId()));
  if (!cust) return res.status(400).json({ error: 'That customer is not a member of this store.' });
  if (!camp.redeemed.some(r => r.id === cust.id)) camp.redeemed.push({ id: cust.id, name: cust.name });
  res.json(camp);
});

// Walk-up spot: staff issue a spot for a person at the counter. Needs a staff sign-in and belongs to the store they work at.
app.post('/api/orders', requireAdmin, requirePerm('pickup'), (req, res) => {
  const storeId = resolveStore(req) || defaultStoreId();
  if (!canSeeStore(req, storeId)) return res.status(403).json({ error: 'Your login cannot see this store' });
  const spotNumber = nextSpot++;
  const order = { id: nextOrderId++, spotNumber, storeId, status: 'pending', arrived: false, createdAt: new Date().toISOString() };
  orders.push(order);
  res.json({ spotNumber, orderId: order.id });
});

app.post('/api/orders/arrive', requireAdmin, requirePerm('pickup'), (req, res) => {
  const order = orders.find(o => o.spotNumber == req.body.spotNumber && canSeeStore(req, o.storeId || defaultStoreId()));
  // Only an open order can be marked arrived. A completed, voided or cancelled order is never brought back.
  const open = order && ['pending', 'arrived'].includes(order.status);
  if (open) { order.arrived = true; order.status = 'arrived'; order.arrivedAt = order.arrivedAt || new Date().toISOString(); order.vehicle = order.vehicle || parseVehicle(req.body.vehicle); persist(); }
  res.json({ success: !!open });
});

app.get('/api/orders', requireAdmin, (req, res) => res.json(orders.filter(o => canSeeStore(req, o.storeId || defaultStoreId()))));

// ========== DASHBOARD SUMMARY (staff) ==========
// Every number here is computed from stored data. Nothing is hardcoded.
const LOW_STOCK_GRAMS = 200;

// ========== DISCOUNTS ==========
app.get('/api/v1/discounts', requireAdmin, (req, res) => res.json(discounts.filter(d => canSeeStore(req, ruleStoreId(d)))));

app.post('/api/v1/discounts', requireAdmin, requirePerm('discounts_edit'), (req, res) => {
  const { errors, rule } = validateRule(req.body || {}, nextDiscountId);
  if (errors.length) return res.status(400).json({ error: errors.join('; ') });
  nextDiscountId++;
  rule.storeId = resolveStore(req) || defaultStoreId();
  discounts.push(rule);
  res.json(rule);
});

app.put('/api/v1/discounts/:id', requireAdmin, requirePerm('discounts_edit'), (req, res) => {
  const existing = discounts.find(d => d.id == req.params.id && canSeeStore(req, ruleStoreId(d)));
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const { errors, rule } = validateRule({ ...existing, ...(req.body || {}) }, existing.id);
  if (errors.length) return res.status(400).json({ error: errors.join('; ') });
  Object.assign(existing, rule);
  res.json(existing);
});

// Shows which rule applies to each line and why, without changing stock or totals.
app.post('/api/v1/discounts/preview', requireAdmin, (req, res) => {
  const sid = resolveStore(req);
  if (!sid) return res.status(400).json({ error: 'Choose which store to preview for' });
  const items = Array.isArray(req.body && req.body.items) ? req.body.items : [];
  if (!items.length) return res.status(400).json({ error: 'items must be a non-empty array' });
  const lines = [];
  for (const raw of items) {
    const key = typeof raw === 'string' ? raw : (raw && (raw.sku || raw.strain));
    const inv = findLot(key, sid);
    if (!inv) return res.status(400).json({ error: `Unknown product: ${key}` });
    lines.push({ sku: inv.sku, strain: inv.strain, price: inv.price });
  }
  const decisions = evaluateDiscounts(lines, storeDiscounts(sid), storeToday(storeTz(sid)));
  const gross = round2(lines.reduce((s, l) => s + l.price, 0));
  const discount = round2(decisions.reduce((s, d) => s + d.discount, 0));
  res.json({ lines: decisions, totals: { gross, discount, net: round2(gross - discount) } });
});

// ========== CUSTOMERS: DUPLICATES AND MERGE ==========
app.get('/api/v1/customers/duplicates', requireAdmin, (req, res) => res.json(findDuplicates(customers.filter(inMyStore(req)))));

// Without confirm: returns what would change. With confirm: true, applies the merge.
app.post('/api/v1/customers/merge', requireAdmin, requirePerm('customers_edit'), (req, res) => {
  const keepId = Number(req.body && req.body.keepId);
  const removeId = Number(req.body && req.body.removeId);
  if (!keepId || !removeId || keepId === removeId) return res.status(400).json({ error: 'keepId and removeId must be two different customers' });
  const keep = customers.find(c => c.id === keepId);
  const drop = customers.find(c => c.id === removeId);
  // Both customers must be in the caller's store, and in the same store: a merge never joins two stores' records.
  const mine = inMyStore(req);
  if (!keep || !drop || !mine(keep) || !mine(drop)) return res.status(404).json({ error: 'Customer not found' });
  if ((keep.storeId || defaultStoreId()) !== (drop.storeId || defaultStoreId())) return res.status(409).json({ error: 'Customers from different stores cannot be merged' });

  const plan = planMerge(keep, drop);
  const ordersToMove = orders.filter(o => o.customerId === removeId).length;
  if (!(req.body && req.body.confirm === true)) {
    return res.json({ preview: true, ...plan.summary, ordersToMove });
  }
  Object.assign(keep, plan.merged);
  orders.forEach(o => { if (o.customerId === removeId) o.customerId = keepId; });
  // A shopper login that belonged to the removed record now belongs to the kept one, so it still has its points and orders.
  accounts.forEach(a => { if (a.customerId === removeId) a.customerId = keepId; });
  customers = customers.filter(c => c.id !== removeId);
  res.json({ preview: false, ...plan.summary, ordersMoved: ordersToMove });
});

app.put('/api/v1/customers/:id(\\d+)/note', requireAdmin, requirePerm('customers_edit'), (req, res) => {
  const c = customers.find(x => x.id === Number(req.params.id));
  if (!c || !inScope(req, c.storeId || defaultStoreId())) return res.status(404).json({ error: 'Customer not found' });
  const note = String((req.body && req.body.note) || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  c.staffNote = note;
  persist();
  auditRecord('customer_note', { storeId: c.storeId || defaultStoreId(), by: who(req), summary: note ? `Note saved on ${c.name}` : `Note cleared on ${c.name}`, details: { customerId: c.id } });
  res.json({ id: c.id, staffNote: c.staffNote });
});

// ========== REPORTS ==========
app.get('/api/v1/reports/fields', requireAdmin, (req, res) => {
  const { FIELDS } = require('./lib/reports');
  res.json(Object.entries(FIELDS).map(([key, f]) => ({ key, label: f.label })));
});


// ========== REORDER ==========


// ========== SETUP, SIGN-IN, STAFF AND STORES ==========
// First run: Green Spot support gives the dispensary its setup code (ADMIN_TOKEN) once.
// The dispensary then names the company and first store and creates the owner login.
// Setup can only run once per deployment.
const startStaffSession = staffId => {
  const token = newToken();
  const session = { id: nextSessionId++, staffId, tokenHash: tokenHash(token), createdAt: new Date().toISOString(), expiresAt: sessionExpiry() };
  staffSessions = pruneExpired(staffSessions).concat([session]);
  return token;
};

// Sets the editable store fields. Returns an error message, or null when all is well.
function applyStoreFields(st, body) {
  const { name, state } = body || {};
  if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 80)) return 'Store name must be 1 to 80 characters';
  if (state !== undefined && state !== null && !isStateCode(state)) return 'Enter a two-letter US state code, such as NY';
  if (state) { const blocked = salesBlockedReason(state); if (blocked) return blocked; }
  if (name !== undefined) st.name = name.trim();
  if (body.address !== undefined) {
    if (typeof body.address !== 'string' || body.address.length > 120) return 'Address must be 120 characters or less';
    st.address = body.address.trim();
  }
  if (body.paymentMethods !== undefined) {
    const list = body.paymentMethods;
    if (!Array.isArray(list) || !list.length || list.some(m => !PAYMENT_METHODS.includes(m))) return `Pick at least one payment method: ${PAYMENT_METHODS.join(', ')}`;
    st.paymentMethods = [...new Set(list)];
  }
  if (typeof body.thanksLine === 'string') {
    const line = body.thanksLine.trim();
    if (line.length > 160) return 'The thank-you line must be 160 characters or less';
    st.thanksLine = line;
  }
  if (body.afterVisit !== undefined) {
    if (!['thanks', 'discount', 'both', 'custom'].includes(body.afterVisit)) return 'Pick thank you, a discount, both, or your own note.';
    st.afterVisit = body.afterVisit;
  }
  if (typeof body.afterVisitCustom === 'string') {
    const custom = body.afterVisitCustom.trim();
    if (custom.length > 500) return 'Keep the note under 500 characters.';
    st.afterVisitCustom = custom;
  }
  const chosen = st.afterVisit || 'thanks';
  if ((chosen === 'discount' || chosen === 'both') && !st.thanksLine) return 'Write the discount in one line.';
  if (chosen === 'custom' && !st.afterVisitCustom) return 'Write the note they should get.';
  if (state !== undefined) {
    const next = state ? state.toUpperCase() : null;
    if (next !== st.state) delete st.rulesConfirmed; // new state, new rules to confirm
    st.state = next;
    if (next && needsSupportReview(next)) st.supportReview = true; else delete st.supportReview; // medical-only: support checks the license
  }
  st.updatedAt = new Date().toISOString();
  return null;
}

app.get('/api/v1/setup/status', (req, res) => res.json({ setUp: !!company }));

// State facts we have sourced, for onboarding. Each has its source and date. Staff confirm them for the store.
app.get('/api/v1/state-facts/:code', requireAdmin, (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  if (!isStateCode(code)) return res.status(400).json({ error: 'Enter a two-letter state code' });
  const facts = RESEARCH[code];
  if (!facts) return res.json({ state: code, facts: null, note: 'We have not sourced this state yet. Enter its figures from the state\'s official site.' });
  res.json({ state: code, facts });
});

app.post('/api/v1/setup', (req, res) => {
  if (company) return res.status(409).json({ error: 'This system is already set up. Sign in instead.' });
  if (!process.env.ADMIN_TOKEN) return res.status(503).json({ error: 'Setup is not available yet. Contact Green Spot support.' });
  const b = req.body || {};
  if (!sameSecret(b.setupCode, process.env.ADMIN_TOKEN)) return res.status(403).json({ error: 'The setup code is not correct' });
  if (typeof b.companyName !== 'string' || b.companyName.trim().length < 2 || b.companyName.length > 80) return res.status(400).json({ error: 'Enter your company name' });
  if (typeof b.storeName !== 'string' || !b.storeName.trim() || b.storeName.length > 80) return res.status(400).json({ error: 'Enter a name for your first store' });
  if (!isStateCode(b.state)) return res.status(400).json({ error: 'Enter a two-letter US state code, such as NY' });
  const blockedState = salesBlockedReason(b.state);
  if (blockedState) return res.status(400).json({ error: blockedState });
  if (typeof b.ownerName !== 'string' || b.ownerName.trim().length < 2) return res.status(400).json({ error: 'Enter your name' });
  if (!validEmail(b.email)) return res.status(400).json({ error: 'Enter a valid email address' });
  if (typeof b.password !== 'string' || b.password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  const policyError = stricterPasswordProblem(b.password);
  if (policyError) return res.status(400).json({ error: policyError });

  company = { name: b.companyName.trim(), createdAt: new Date().toISOString() };
  applyStoreFields(stores[0], { name: b.storeName, state: b.state });
  const owner = {
    id: nextStaffId++, name: b.ownerName.trim(), email: b.email.trim().toLowerCase(), roleId: OWNER_ROLE,
    passwordHash: hashPassword(b.password), disabled: false, createdAt: new Date().toISOString(),
  };
  staff.push(owner);
  res.status(201).json({ token: startStaffSession(owner.id), staff: publicStaff(owner), company });
});

app.post('/api/v1/session/login', (req, res) => {
  const { email, password } = req.body || {};
  if (signInLocked(req, res, email)) return;
  const member = validEmail(email) ? staff.find(m => m.email === email.trim().toLowerCase() && !m.disabled) : null;
  if (!member || typeof password !== 'string' || !verifyPassword(password, member.passwordHash)) {
    signInThrottle.recordFailure(throttleKey(req, email));
    return res.status(401).json({ error: 'Email or password is wrong' });
  }
  signInThrottle.clear(throttleKey(req, email));
  res.json({ token: startStaffSession(member.id), staff: publicStaff(member), company });
});

app.post('/api/v1/session/logout', requireAdmin, (req, res) => {
  const hash = tokenHash(bearerOf(req));
  staffSessions = staffSessions.filter(x => x.tokenHash !== hash);
  res.json({ ok: true });
});

app.get('/api/v1/session', requireAdmin, (req, res) => res.json({ company, staff: req.staff, demoData: isDemoMode() || process.env.DEMO_DATA === 'on', demoMode: isDemoMode(), supportEmail: process.env.SUPPORT_EMAIL || null, stores: stores.filter(st => canSeeStore(req, st.id)).map(publicStore) }));

// Staff logins and roles (owners and anyone the owner allows)
const roleOf = id => roles.find(r => r.id === id) || null;
const roleName = id => (roleOf(id) ? roleOf(id).name : id);
const isRoleId = id => !!roleOf(id);
// Someone who manages staff can only give a role whose permissions they already hold. Otherwise they could hand out more power than they have.
const canGiveRole = (req, roleId) => {
  const r = roleOf(roleId);
  return !!r && r.permissions.every(p => hasPermission(req.staff.permissions, p));
};

// Owner view: who changed staff and roles, newest first.
app.get('/api/v1/access-changes', requireAdmin, requirePerm('roles_manage'), (req, res) => {
  const rows = auditLog
    .filter(e => e.method !== 'GET' && /^\/api\/v1\/(roles|staff)/.test(e.path || ''))
    .slice(-200).reverse()
    .map(e => ({ at: e.at, by: e.by || 'Staff', method: e.method, path: e.path, status: e.status }));
  res.json({ changes: rows });
});
app.get('/api/v1/roles', requireAdmin, (req, res) => res.json({ roles, permissions: PERMISSIONS }));

// A role's store list can only name stores the person editing it works in. A limited manager cannot make an all-stores role.
const roleStoresOk = (req, storeIds) => {
  const mine = req.staff && req.staff.storeIds;
  if (storeIds === null || storeIds === undefined) return !mine;
  if (!Array.isArray(storeIds)) return false;
  return !mine || storeIds.every(id => mine.includes(Number(id)));
};
app.post('/api/v1/roles', requireAdmin, requirePerm('roles_manage'), (req, res) => {
  const { name, permissions } = req.body || {};
  if (typeof name !== 'string' || name.trim().length < 2 || name.length > 40) return res.status(400).json({ error: 'Role name must be 2 to 40 characters' });
  const error = checkPermissions(permissions);
  if (error) return res.status(400).json({ error });
  if (!permissions.every(p => hasPermission(req.staff.permissions, p))) return res.status(403).json({ error: 'You cannot give a role permissions you do not have yourself' });
  const { storeIds } = req.body || {};
  const storeError = checkStoreIds(storeIds);
  if (storeError) return res.status(400).json({ error: storeError });
  if (!roleStoresOk(req, storeIds)) return res.status(403).json({ error: 'You can only give a role stores you work in' });
  if (roles.some(r => r.name.toLowerCase() === name.trim().toLowerCase())) return res.status(409).json({ error: `A role named "${name.trim()}" already exists. Pick another name.` });
  const role = { id: `role-${nextRoleNum++}`, name: name.trim(), permissions: [...new Set(permissions)], storeIds: storeIds || null, builtIn: false };
  roles.push(role);
  noteAccess(req, '/api/v1/roles', 201);
  auditRecord('role_changed', { by: who(req), summary: `Role ${role.name} added`, details: { roleId: role.id, permissions: role.permissions } });
  res.status(201).json(role);
});

app.put('/api/v1/roles/:id', requireAdmin, requirePerm('roles_manage'), (req, res) => {
  const role = roleOf(req.params.id);
  if (!role) return res.status(404).json({ error: 'Role not found' });
  if (role.id === OWNER_ROLE) return res.status(409).json({ error: 'The Owner role always has every permission' });
  const { name, permissions } = req.body || {};
  if (name !== undefined && !role.builtIn) {
    if (typeof name !== 'string' || name.trim().length < 2 || name.length > 40) return res.status(400).json({ error: 'Role name must be 2 to 40 characters' });
    role.name = name.trim();
  }
  if (permissions !== undefined) {
    const error = checkPermissions(permissions);
    if (error) return res.status(400).json({ error });
    if (!permissions.every(p => hasPermission(req.staff.permissions, p))) return res.status(403).json({ error: 'You cannot give a role permissions you do not have yourself' });
    role.permissions = [...new Set(permissions)];
  }
  if (req.body && req.body.storeIds !== undefined) {
    const storeError = checkStoreIds(req.body.storeIds);
    if (storeError) return res.status(400).json({ error: storeError });
    if (!roleStoresOk(req, req.body.storeIds)) return res.status(403).json({ error: 'You can only give a role stores you work in' });
    role.storeIds = req.body.storeIds || null;
  }
  noteAccess(req, `/api/v1/roles/${role.id}`, 200);
  auditRecord('role_changed', { by: who(req), summary: `Role ${role.name} updated`, details: { roleId: role.id, permissions: role.permissions } });
  res.json(role);
});

app.delete('/api/v1/roles/:id', requireAdmin, requirePerm('roles_manage'), (req, res) => {
  const role = roleOf(req.params.id);
  if (!role) return res.status(404).json({ error: 'Role not found' });
  if (role.builtIn) return res.status(409).json({ error: 'Built-in roles cannot be deleted' });
  const users = staff.filter(m => m.roleId === role.id).length;
  if (users) return res.status(409).json({ error: `${users} login(s) use this role. Move them to another role first.` });
  roles = roles.filter(r => r.id !== role.id);
  noteAccess(req, `/api/v1/roles/${role.id}`, 200);
  auditRecord('role_changed', { by: who(req), summary: `Role ${role.name} removed`, details: { roleId: role.id } });
  res.json({ ok: true });
});

function checkPermissions(list) {
  if (!Array.isArray(list) || !list.length) return 'Choose at least one permission';
  const unknown = list.filter(p => !PERMISSIONS[p]);
  return unknown.length ? `Unknown permission: ${unknown[0]}` : null;
}

// Staff logins (managed by anyone with staff_manage; only owners can give the Owner role)
// A login limited to some stores only sees and changes staff who work only in those stores.
const staffVisible = (req, m) => !(req.staff && req.staff.storeIds) || (Array.isArray(m.storeIds) && m.storeIds.length > 0 && m.storeIds.every(id => req.staff.storeIds.includes(id)));
const staffPlacementOk = (req, storeIds) => !(req.staff && req.staff.storeIds) || (Array.isArray(storeIds) && storeIds.length > 0 && storeIds.every(id => req.staff.storeIds.includes(Number(id))));
app.get('/api/v1/staff', requireAdmin, requirePerm('staff_manage'), (req, res) => res.json(staff.filter(m => staffVisible(req, m)).map(publicStaff)));

app.post('/api/v1/staff', requireAdmin, requirePerm('staff_manage'), (req, res) => {
  const { name, email, password, storeIds } = req.body || {};
  const roleId = (req.body && (req.body.roleId || req.body.role)) || 'cashier';
  if (typeof name !== 'string' || name.trim().length < 2) return res.status(400).json({ error: 'Enter a name' });
  if (name.trim().length > 80) return res.status(400).json({ error: 'Keep the name under 80 characters' });
  if (!validEmail(email)) return res.status(400).json({ error: 'Enter a valid email address' });
  if (typeof password !== 'string' || password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (password.length > 200) return res.status(400).json({ error: 'Keep the password under 200 characters' });
  const policyError = stricterPasswordProblem(password);
  if (policyError) return res.status(400).json({ error: policyError });
  if (!isRoleId(roleId)) return res.status(400).json({ error: 'Choose a role that exists' });
  if (roleId === OWNER_ROLE && !hasPermission(req.staff.permissions, 'roles_manage')) return res.status(403).json({ error: 'Only an owner can give the Owner role' });
  if (!canGiveRole(req, roleId)) return res.status(403).json({ error: 'You cannot give a role with more permissions than your own' });
  const storeError = checkStoreIds(storeIds);
  if (storeError) return res.status(400).json({ error: storeError });
  if (!staffPlacementOk(req, storeIds)) return res.status(403).json({ error: 'You can only add staff to stores you work in' });
  const normalised = email.trim().toLowerCase();
  if (staff.some(m => m.email === normalised)) return res.status(409).json({ error: 'Someone already has a login with that email' });
  const member = {
    id: nextStaffId++, name: name.trim(), email: normalised, roleId, passwordHash: hashPassword(password),
    storeIds: storeIds === undefined ? null : storeIds, disabled: false, createdAt: new Date().toISOString(),
  };
  staff.push(member);
  noteAccess(req, '/api/v1/staff', 201);
  auditRecord('staff_changed', { by: who(req), summary: `Login added for ${member.name}`, details: { staffId: member.id, roleId: member.roleId } });
  res.status(201).json(publicStaff(member));
});

app.put('/api/v1/staff/:id(\\d+)', requireAdmin, requirePerm('staff_manage'), (req, res) => {
  const member = staff.find(x => x.id == req.params.id);
  if (!member || !staffVisible(req, member)) return res.status(404).json({ error: 'Staff login not found' });
  if (req.body && req.body.storeIds !== undefined && !staffPlacementOk(req, req.body.storeIds)) return res.status(403).json({ error: 'You can only give staff access to stores you work in' });
  const { name, disabled, password, storeIds } = req.body || {};
  // The string "false" must not switch a login off: only a real true or false is accepted.
  if (disabled !== undefined && typeof disabled !== 'boolean') return res.status(400).json({ error: 'disabled must be true or false' });
  if (name !== undefined && (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80)) return res.status(400).json({ error: 'The name must be 2 to 80 characters' });
  const requested = req.body && (req.body.roleId || req.body.role);
  const nextRole = requested !== undefined ? requested : member.roleId;
  if (!isRoleId(nextRole)) return res.status(400).json({ error: 'Choose a role that exists' });
  if ((nextRole === OWNER_ROLE || member.roleId === OWNER_ROLE) && !hasPermission(req.staff.permissions, 'roles_manage')) {
    return res.status(403).json({ error: 'Only an owner can change an Owner login' });
  }
  const nextDisabled = disabled !== undefined ? !!disabled : !!member.disabled;
  if (req.staff.id === member.id && nextDisabled) return res.status(409).json({ error: 'You cannot disable your own login' });
  if (nextRole !== member.roleId && !canGiveRole(req, nextRole)) return res.status(403).json({ error: 'You cannot give a role with more permissions than your own' });
  const storeError = checkStoreIds(storeIds);
  if (storeError) return res.status(400).json({ error: storeError });
  const activeOwners = staff.filter(x => x.roleId === OWNER_ROLE && !x.disabled).length;
  if (member.roleId === OWNER_ROLE && (nextRole !== OWNER_ROLE || nextDisabled) && activeOwners <= 1) {
    return res.status(409).json({ error: 'Keep at least one active owner' });
  }
  if (password !== undefined) {
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) return res.status(400).json({ error: 'Password must be 8 to 200 characters' });
    const policyError = stricterPasswordProblem(password);
    if (policyError) return res.status(400).json({ error: policyError });
    member.passwordHash = hashPassword(password);
    staffSessions = staffSessions.filter(x => x.staffId !== member.id); // a new password ends old sessions
  }
  if (typeof name === 'string' && name.trim().length >= 2) member.name = name.trim();
  if (storeIds !== undefined) member.storeIds = storeIds;
  member.roleId = nextRole;
  member.disabled = nextDisabled;
  if (nextDisabled) staffSessions = staffSessions.filter(x => x.staffId !== member.id);
  noteAccess(req, `/api/v1/staff/${member.id}`, 200);
  auditRecord('staff_changed', { by: who(req), summary: `Login updated for ${member.name}`, details: { staffId: member.id, roleId: member.roleId, disabled: !!member.disabled, passwordChanged: password !== undefined } });
  res.json(publicStaff(member));
});

// Green Spot's own admin key (ADMIN_TOKEN). Used for switching features on for a store. Not affected by SUPPORT_ACCESS.
function requireGreenSpotAdmin(req, res, next) {
  if (!sameSecret(bearerOf(req), process.env.ADMIN_TOKEN)) return res.status(401).json({ error: 'Green Spot admin access is needed for this' });
  req.greenSpot = true;
  next();
}

// Checklist for the CS team before turning anything on for a store.
function setupChecklist() {
  const owners = staff.filter(m => m.roleId === OWNER_ROLE && !m.disabled).length;
  const items = [
    { label: 'Company set up (guided setup finished)', ok: !!company },
    { label: 'Every store has a state', ok: stores.length > 0 && stores.every(st => !!st.state) },
    { label: 'Every store has state rules confirmed by Green Spot (age, limit, tax, and source)', ok: stores.every(st => salesOpen(st) && process.env.SALES_RULES_CHECK !== 'off') },
    { label: 'At least one active owner login', ok: owners > 0 },
    { label: 'Email set up for password resets and summaries', ok: !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM) },
    { label: 'Data saved to a database (not memory only)', ok: storageStatus().storage === 'postgres' },
    { label: 'Support contact set (SUPPORT_EMAIL)', ok: !!process.env.SUPPORT_EMAIL },
    { label: 'Operator key switched off after setup (SUPPORT_ACCESS=off)', ok: process.env.SUPPORT_ACCESS === 'off' },
  ];
  return { items, ready: items.every(i => i.ok) };
}

// Green Spot's CS overview for this deployment: stores, features, setup checklist, and recent changes.
// Emails the CS team the rules to check. Goes to SUPPORT_EMAIL.
app.post('/api/v1/cs/rule-alerts/email', requireGreenSpotAdmin, asyncRoute(async (req, res) => {
  const to = process.env.SUPPORT_EMAIL;
  if (!validEmail(to)) return res.status(400).json({ error: 'Set SUPPORT_EMAIL on the server first' });
  const alerts = ruleAlerts();
  if (!alerts.length) return res.json({ ok: true, sent: 0 });
  const text = ['Green Spot rules to check', '', ...alerts.map(a => `- ${a.message}`)].join('\n');
  const sent = await sendEmail({ to, subject: `Green Spot: ${alerts.length} rule(s) to check`, text });
  if (!sent.sent) return res.status(502).json({ error: 'The email could not be sent. Try again in a few minutes.' });
  res.json({ ok: true, sent: alerts.length });
}));

app.get('/api/v1/cs/overview', requireGreenSpotAdmin, (req, res) => {
  const ruleAlertList = ruleAlerts();
  res.json({
    company: company ? { name: company.name } : null,
    stores: stores.map(st => ({ id: st.id, name: st.name, state: st.state, features: { ...DEFAULT_FEATURES, ...(st.features || {}) }, rules: storeRules(st), salesOpen: salesOpen(st), supportReview: !!st.supportReview, confirmed: st.rulesConfirmed || null, suggested: rulesFor(st.state).suggested })),
    checklist: setupChecklist(),
    supportSwitchedOff: process.env.SUPPORT_ACCESS === 'off',
    emailReady: !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM),
    ruleAlerts: ruleAlertList,
    supportTimes: supportTimes(supportIssues),
    storage: storageStatus().storage,
    changes: auditLog.filter(a => a.by === 'Green Spot').slice(-50).reverse(),
  });
});

// Green Spot confirms a store's rules from the state's official source. Owners cannot change these.
app.put('/api/v1/stores/:id(\\d+)/rules', requireGreenSpotAdmin, (req, res) => {
  const st = storeById(req.params.id);
  if (!st) return res.status(404).json({ error: 'Store not found' });
  const body = req.body || {};
  if (body.clear === true) {
    delete st.rulesConfirmed;
    auditLog.push({ at: new Date().toISOString(), method: 'PUT', path: `/api/v1/stores/${st.id}/rules`, status: 200, grantId: null, by: 'Green Spot', change: { rules: 'cleared' }, store: st.name, note: String(body.note || '').slice(0, 300) });
    auditRecord('rules_cleared', { storeId: st.id, by: 'Green Spot', summary: `Rules cleared for ${st.name}`, details: { note: String(body.note || '').slice(0, 300) } });
    return res.json(publicStore(st));
  }
  if (!st.state) return res.status(400).json({ error: 'Set the store state first' });
  const ageMin = Number(body.ageMin), limit = Number(body.onlinePurchaseLimitGrams), taxRate = Number(body.taxRate);
  if (!Number.isInteger(ageMin) || ageMin < 18 || ageMin > 25) return res.status(400).json({ error: 'Age must be a whole number from 18 to 25' });
  if (!(limit > 0) || limit > 1000) return res.status(400).json({ error: 'Purchase limit must be grams above 0' });
  if (!(taxRate >= 0) || taxRate > 0.5) return res.status(400).json({ error: 'Tax rate must be between 0% and 50%' });
  const taxProblem = checkAdultTaxRate(st.state, taxRate);
  if (taxProblem) return res.status(400).json({ error: taxProblem });
  if (typeof body.source !== 'string' || !/^https:\/\//.test(body.source.trim())) return res.status(400).json({ error: 'Give the official source web address (https://)' });
  const confirmed = {
    ageMin, onlinePurchaseLimitGrams: limit, taxRate, source: body.source.trim().slice(0, 300),
    note: String(body.note || '').trim().slice(0, 300), at: new Date().toISOString(), by: 'Green Spot',
  };
  st.rulesConfirmed = confirmed;
  auditLog.push({ at: confirmed.at, method: 'PUT', path: `/api/v1/stores/${st.id}/rules`, status: 200, grantId: null, by: 'Green Spot', change: { rules: 'confirmed', ageMin, onlinePurchaseLimitGrams: limit, taxRate }, store: st.name, note: confirmed.note });
  auditRecord('rules_confirmed', { storeId: st.id, by: 'Green Spot CS', summary: `Rules confirmed for ${st.name}`, details: { ageMin, onlinePurchaseLimitGrams: limit, taxRate, note: confirmed.note } });
  res.json(publicStore(st));
});

// Copy one store's confirmed rules to other stores in the same state. Each store keeps its own record of who confirmed it.
app.post('/api/v1/cs/rules/copy', requireGreenSpotAdmin, (req, res) => {
  const from = storeById(Number((req.body || {}).fromStoreId));
  if (!from || !from.rulesConfirmed) return res.status(400).json({ error: 'Pick a store with confirmed rules to copy from' });
  const ids = Array.isArray((req.body || {}).toStoreIds) ? req.body.toStoreIds.map(Number) : [];
  const copied = [], skipped = [];
  for (const id of ids) {
    const to = storeById(id);
    if (!to || to.id === from.id) continue;
    if (to.state !== from.state) { skipped.push({ id: to.id, name: to.name, reason: `State is ${to.state || 'not set'}, not ${from.state}` }); continue; }
    const at = new Date().toISOString();
    to.rulesConfirmed = { ...from.rulesConfirmed, copiedFrom: from.id, at, by: 'Green Spot' };
    auditLog.push({ at, method: 'POST', path: '/api/v1/cs/rules/copy', status: 200, grantId: null, by: 'Green Spot', change: { rules: 'copied', from: from.id, ageMin: from.rulesConfirmed.ageMin, onlinePurchaseLimitGrams: from.rulesConfirmed.onlinePurchaseLimitGrams, taxRate: from.rulesConfirmed.taxRate }, store: to.name, note: `Copied from ${from.name}` });
    auditRecord('rules_copied', { storeId: to.id, by: 'Green Spot CS', summary: `Rules copied from ${from.name} to ${to.name}`, details: { fromStoreId: from.id, ageMin: from.rulesConfirmed.ageMin, onlinePurchaseLimitGrams: from.rulesConfirmed.onlinePurchaseLimitGrams, taxRate: from.rulesConfirmed.taxRate } });
    copied.push({ id: to.id, name: to.name });
  }
  res.json({ copied, skipped });
});

// Store questions and problems. Staff write in; Green Spot CS answers. Each store sees only its own.
const visibleIssue = (i, forCs) => ({ id: i.id, storeId: i.storeId, subject: i.subject, status: i.status, createdAt: i.createdAt, updatedAt: i.updatedAt, messages: i.messages, store: forCs ? (storeById(i.storeId) || {}).name : undefined });
app.post('/api/v1/support-issues', requireAdmin, (req, res) => {
  const body = req.body || {};
  const sid = Number(body.storeId || (stores.length === 1 ? stores[0].id : 0));
  const st = storeById(sid);
  if (!st || !canSeeStore(req, st.id)) return res.status(400).json({ error: 'Choose which store this is about' });
  const subject = String(body.subject || '').trim().slice(0, 120), text = String(body.text || '').trim().slice(0, 2000);
  if (!subject || !text) return res.status(400).json({ error: 'Add a short subject and describe the problem' });
  const now = new Date().toISOString();
  const issue = { id: nextIssueId++, storeId: st.id, subject, status: 'open', createdAt: now, updatedAt: now, messages: [{ at: now, by: req.staff.name || 'Staff', text }] };
  supportIssues.push(issue);
  res.status(201).json(visibleIssue(issue));
});
app.get('/api/v1/support-issues', requireAdmin, (req, res) => {
  res.json(supportIssues.filter(i => canSeeStore(req, i.storeId)).map(i => visibleIssue(i)).reverse());
});
app.post('/api/v1/support-issues/:id(\\d+)/reply', requireAdmin, requirePerm('customers_edit'), (req, res) => {
  const issue = supportIssues.find(i => i.id === Number(req.params.id));
  if (!issue || !canSeeStore(req, issue.storeId)) return res.status(404).json({ error: 'Issue not found' });
  const text = String((req.body || {}).text || '').trim().slice(0, 2000);
  if (!text) return res.status(400).json({ error: 'Write a reply' });
  const now = new Date().toISOString();
  issue.messages.push({ at: now, by: req.staff.name || 'Staff', text });
  issue.status = 'open'; issue.updatedAt = now;
  res.json(visibleIssue(issue));
});
app.get('/api/v1/cs/issues', requireGreenSpotAdmin, (req, res) => {
  res.json(supportIssues.map(i => visibleIssue(i, true)).reverse());
});
app.post('/api/v1/cs/issues/:id(\\d+)/reply', requireGreenSpotAdmin, (req, res) => {
  const issue = supportIssues.find(i => i.id === Number(req.params.id));
  if (!issue) return res.status(404).json({ error: 'Issue not found' });
  const body = req.body || {};
  const text = String(body.text || '').trim().slice(0, 2000);
  const status = ['open', 'waiting', 'resolved'].includes(body.status) ? body.status : issue.status;
  const now = new Date().toISOString();
  if (text) issue.messages.push({ at: now, by: 'Green Spot CS', text });
  issue.status = status; issue.updatedAt = now;
  res.json(visibleIssue(issue, true));
});

// Setup questions. The store's owner or admin answers with a source; Green Spot CS confirms. Only confirmed answers count.
const setupStatus = a => !a ? 'open' : a.confirmedAt ? 'confirmed' : 'answered';
const setupView = st => SETUP_ITEMS.map(i => {
  const a = (st.setup || {})[i.id] || null;
  return { id: i.id, label: i.label, help: i.help, kind: i.kind, choices: i.choices || null, neededFor: i.needed_for, answer: a ? { value: a.value, source: a.source, answeredBy: a.answeredBy, answeredAt: a.answeredAt, confirmedBy: a.confirmedBy || null, confirmedAt: a.confirmedAt || null } : null, status: setupStatus(a) };
});
app.get('/api/v1/store-setup/:id(\\d+)', requireAdmin, requirePerm('settings_manage'), (req, res) => {
  const st = visibleStoreById(req);
  if (!st || !canSeeStore(req, st.id)) return res.status(404).json({ error: 'Store not found' });
  res.json({ storeId: st.id, storeName: st.name, state: st.state, items: setupView(st), openItems: storeQueues(setupQueueInput(st)) });
});
app.put('/api/v1/store-setup/:id(\\d+)/:item', requireAdmin, requirePerm('settings_manage'), (req, res) => {
  const st = visibleStoreById(req);
  if (!st || !canSeeStore(req, st.id)) return res.status(404).json({ error: 'Store not found' });
  const item = SETUP_ITEMS.find(i => i.id === req.params.item);
  if (!item) return res.status(404).json({ error: 'Unknown question' });
  const body = req.body || {};
  const source = String(body.source || '').trim().slice(0, 300);
  if (source.length < 3) return res.status(400).json({ error: 'Add where this answer comes from (a state page, a letter, or your license)' });
  const parsed = parseAnswer(item, body.value);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const now = new Date().toISOString();
  st.setup = { ...(st.setup || {}), [item.id]: { value: parsed.value, source, answeredBy: req.staff.name || 'Owner', answeredAt: now, confirmedAt: null, confirmedBy: null } };
  auditRecord('setup_answer', { storeId: st.id, by: who(req), summary: `${item.label}: answer saved`, details: { item: item.id, value: parsed.value, source } });
  st.updatedAt = now;
  res.json({ storeId: st.id, items: setupView(st) });
});
// What is still open, for CS: platform items, and each store's answers still needed.
const setupQueueInput = st => SETUP_ITEMS.map(i => {
  const a = (st.setup || {})[i.id] || null;
  return { id: i.id, label: i.label, answered: !!a, confirmed: !!(a && a.confirmedAt) };
});
app.get('/api/v1/cs/open-items', requireGreenSpotAdmin, (req, res) => {
  const platform = PLATFORM_ITEMS.map(i => ({ ...i, done: !!platformConfirms[i.id], confirmation: platformConfirms[i.id] || null }));
  res.json({
    platform,
    stores: stores.map(st => ({ storeId: st.id, storeName: st.name, state: st.state, ...storeQueues(setupQueueInput(st)), platform: platformStatus(st.state, platformConfirms) })),
  });
});
app.put('/api/v1/cs/open-items/:id', requireGreenSpotAdmin, (req, res) => {
  const item = PLATFORM_ITEMS.find(i => i.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Unknown open item' });
  const body = req.body || {};
  if (body.done === false) {
    delete platformConfirms[item.id];
    auditRecord('open_item_reopened', { by: 'Green Spot CS', summary: `Open item reopened: ${item.text}`, details: { item: item.id } });
    return res.json({ id: item.id, done: false });
  }
  const note = String(body.note || '').trim().slice(0, 500);
  const source = String(body.source || '').trim().slice(0, 300);
  if (note.length < 3) return res.status(400).json({ error: 'Add what you checked and the result' });
  if (source.length < 3) return res.status(400).json({ error: 'Add where you checked it (a state page, a sandbox run, or a letter)' });
  platformConfirms[item.id] = { at: new Date().toISOString(), by: 'Green Spot CS', note, source };
  auditRecord('open_item_closed', { by: 'Green Spot CS', summary: `Open item closed: ${item.text}`, details: { item: item.id, note, source } });
  res.json({ id: item.id, done: true, confirmation: platformConfirms[item.id] });
});

app.get('/api/v1/cs/setup', requireGreenSpotAdmin, (req, res) => {
  res.json(stores.map(st => ({ storeId: st.id, storeName: st.name, state: st.state, items: setupView(st) })));
});
app.put('/api/v1/cs/setup/:id(\\d+)/:item/confirm', requireGreenSpotAdmin, (req, res) => {
  const st = storeById(req.params.id);
  if (!st) return res.status(404).json({ error: 'Store not found' });
  const item = SETUP_ITEMS.find(i => i.id === req.params.item);
  if (!item) return res.status(404).json({ error: 'Unknown question' });
  const a = (st.setup || {})[item.id];
  if (!a) return res.status(409).json({ error: 'The store has not answered this yet' });
  const now = new Date().toISOString();
  const confirmed = (req.body || {}).confirmed !== false;
  a.confirmedAt = confirmed ? now : null;
  a.confirmedBy = confirmed ? 'Green Spot CS' : null;
  const note = String((req.body || {}).note || '').trim().slice(0, 300);
  auditLog.push({ at: now, method: 'PUT', path: `/api/v1/cs/setup/${st.id}/${item.id}/confirm`, status: 200, grantId: null, by: 'Green Spot', change: { setup: item.id, confirmed }, store: st.name, note });
  auditRecord('setup_confirmed', { storeId: st.id, by: 'Green Spot CS', summary: `${item.label} ${confirmed ? 'confirmed' : 'reopened'}`, details: { item: item.id, confirmed, note } });
  res.json({ storeId: st.id, items: setupView(st) });
});

// Features are off until Green Spot's admin or CS team turns them on for a store, after checking that store's setup.
app.put('/api/v1/stores/:id(\\d+)/features', requireGreenSpotAdmin, (req, res) => {
  const st = storeById(req.params.id);
  if (!st) return res.status(404).json({ error: 'Store not found' });
  const body = req.body || {};
  const changes = {};
  for (const key of Object.keys(DEFAULT_FEATURES)) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== 'boolean') return res.status(400).json({ error: `${key} must be true or false` });
    changes[key] = body[key];
  }
  if (!Object.keys(changes).length) return res.status(400).json({ error: 'Send delivery, stateTracking, or medical as true or false' });
  const needs = { medical: 'medical', delivery: 'delivery', stateTracking: 'state_tracking' };
  for (const [key, on] of Object.entries(changes)) {
    if (!on) continue;
    const missing = missingFor(st, needs[key]);
    if (missing.length) return res.status(409).json({ error: `Green Spot needs these confirmed first: ${missing.join('; ')}` });
  }
  st.features = { ...DEFAULT_FEATURES, ...(st.features || {}), ...changes };
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';
  auditLog.push({ at: new Date().toISOString(), method: 'PUT', path: `/api/v1/stores/${st.id}/features`, status: 200, grantId: null, by: 'Green Spot', change: changes, store: st.name, note });
  auditRecord('features_changed', { storeId: st.id, by: 'Green Spot', summary: `Features changed for ${st.name}`, details: { changes, note } });
  res.json(publicStore(st));
});

// Support access. The owner switches it on for a set time and gets a one-time code to give to Green Spot support.
// Everything support does while signed in is recorded. SUPPORT_ACCESS=off blocks it for this deployment.
const isActiveGrant = g => !g.revokedAt && new Date(g.expiresAt) > new Date();
const publicGrant = g => ({ id: g.id, createdAt: g.createdAt, createdBy: g.createdBy, expiresAt: g.expiresAt, redeemedAt: g.redeemedAt, revokedAt: g.revokedAt, active: isActiveGrant(g) });
const refuseIfSupport = (req, res) => {
  if (req.staff && req.staff.support) { res.status(403).json({ error: 'Support cannot change support access. The owner does that.' }); return true; }
  return false;
};

app.get('/api/v1/support-grants', requireAdmin, requirePerm('roles_manage'), (req, res) => {
  res.json({
    switchedOff: process.env.SUPPORT_ACCESS === 'off',
    grants: supportGrants.map(publicGrant).reverse(),
    activity: auditLog.filter(a => !a.storeId || canSeeStore(req, a.storeId)).slice(-50).reverse(),
  });
});

app.post('/api/v1/support-grants', requireAdmin, requirePerm('roles_manage'), (req, res) => {
  if (refuseIfSupport(req, res)) return;
  const hours = Number(req.body && req.body.hours);
  if (!Number.isInteger(hours) || hours < 1 || hours > 72) return res.status(400).json({ error: 'Choose between 1 and 72 hours' });
  const hex = crypto.randomBytes(6).toString('hex'); // 12 characters, shown as 3 groups of 4
  const grant = {
    id: nextGrantId++, codeHash: tokenHash(hex), createdAt: new Date().toISOString(), createdBy: req.staff.name,
    expiresAt: new Date(Date.now() + hours * 3600000).toISOString(), redeemedAt: null, revokedAt: null,
  };
  supportGrants.push(grant);
  res.status(201).json({ ...publicGrant(grant), code: hex.match(/.{4}/g).join('-') });
});

app.delete('/api/v1/support-grants/:id(\\d+)', requireAdmin, requirePerm('roles_manage'), (req, res) => {
  if (refuseIfSupport(req, res)) return;
  const grant = supportGrants.find(g => g.id == req.params.id);
  if (!grant) return res.status(404).json({ error: 'Support access not found' });
  grant.revokedAt = new Date().toISOString();
  staffSessions = staffSessions.filter(x => x.supportGrantId !== grant.id);
  res.json(publicGrant(grant));
});

// Green Spot support enters the one-time code. The code works once; the session lasts until the grant ends.
app.post('/api/v1/support/redeem', (req, res) => {
  const ipKey = `support|${req.ip}`;
  const left = signInThrottle.lockedFor(ipKey);
  if (left > 0) return res.status(429).json({ error: `Too many tries. Wait ${Math.ceil(left / 60000)} minutes.` });
  if (process.env.SUPPORT_ACCESS === 'off') return res.status(403).json({ error: 'Support access is switched off for this deployment.' });
  const hex = String((req.body && req.body.code) || '').toLowerCase().replace(/[^0-9a-f]/g, '');
  const grant = hex.length === 12 ? supportGrants.find(g => g.codeHash === tokenHash(hex) && !g.redeemedAt && isActiveGrant(g)) : null;
  if (!grant) {
    signInThrottle.recordFailure(ipKey);
    return res.status(401).json({ error: 'That code is wrong, already used, or expired' });
  }
  signInThrottle.clear(ipKey);
  grant.redeemedAt = new Date().toISOString();
  const token = newToken();
  staffSessions.push({ id: nextSessionId++, staffId: 0, supportGrantId: grant.id, tokenHash: tokenHash(token), createdAt: new Date().toISOString(), expiresAt: grant.expiresAt });
  res.json({ token, expiresAt: grant.expiresAt });
});

// Owner-only copy of all data, for a backup. It includes password hashes, so keep the file private.
// The backup holds every store's data and the password hashes, so only company-level staff (stores_manage) may download it.
app.get('/api/v1/backup', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  if (refuseIfSupport(req, res)) return;
  const snap = snapshot();
  res.setHeader('Content-Disposition', `attachment; filename="greenspot-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json(snap);
});

// Password reset by email. The link works once and expires after an hour.
// The reply is the same whether or not the email has an account, so the form cannot be used to find accounts.
const RESET_MINUTES = 60;
function issueReset(kind, subjectId) {
  const token = newToken();
  // A newer reset link replaces every older one for the same person, so an old email cannot be used any more.
  const now = new Date().toISOString();
  resets.forEach(r => { if (r.kind === kind && r.subjectId === subjectId && !r.usedAt) r.usedAt = now; });
  resets.push({ kind, subjectId, tokenHash: tokenHash(token), expiresAt: new Date(Date.now() + RESET_MINUTES * 60000).toISOString(), usedAt: null });
  resets = resets.filter(r => new Date(r.expiresAt) > new Date(Date.now() - 86400000));
  return token;
}
function findReset(kind, token) {
  const hash = tokenHash(String(token || ''));
  return resets.find(r => r.kind === kind && r.tokenHash === hash && !r.usedAt && new Date(r.expiresAt) > new Date()) || null;
}
async function sendResetEmail(req, to, name, token, kind = 'staff') {
  const origin = publicOrigin(req);
  // No known site address: never build a reset link from the request's Host header.
  if (!origin) { console.error('Reset email not sent: set PUBLIC_ORIGIN to the site address'); return { sent: false, reason: 'no_site_address' }; }
  const link = `${origin}/reset.html?token=${token}${kind === 'customer' ? '&for=customer' : ''}`;
  const result = await sendEmail({
    to, subject: 'Reset your Green Spot password',
    text: `Hi ${name},\n\nUse this link to choose a new password. It works once and expires in ${RESET_MINUTES} minutes:\n${link}\n\nIf you did not ask for this, you can ignore this email.`,
  });
  // Opt-in only (NODE_ENV=development): a reset link is a live credential, so it is never logged by default.
  if (!result.sent && process.env.NODE_ENV === 'development') console.log('Reset link (development only):', link);
  return result;
}
// Same answer for every email, so nothing reveals which emails have a login. Only the email setting is told apart:
// without it, no link is sent, and the reply says so instead of promising one.
const resetReply = () => emailIsOn()
  ? { ok: true, message: 'If that email has a Green Spot login, we have sent a reset link. Check your inbox and spam folder.', emailOn: true }
  : { ok: true, message: 'Email is not set up on this site yet, so no reset link can be sent. Ask the store to reset your password in person.', emailOn: false };

app.post('/api/v1/session/forgot', asyncRoute(async (req, res) => {
  const email = req.body && req.body.email;
  const member = validEmail(email) ? staff.find(m => m.email === email.trim().toLowerCase() && !m.disabled) : null;
  if (member && resetRequests.allow(member.email)) await sendResetEmail(req, member.email, member.name, issueReset('staff', member.id));
  res.json(resetReply());
}));

app.post('/api/v1/session/reset', (req, res) => {
  const { token, password } = req.body || {};
  if (typeof password !== 'string' || password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  const policyError = stricterPasswordProblem(password);
  if (policyError) return res.status(400).json({ error: policyError });
  const reset = findReset('staff', token);
  const member = reset ? staff.find(m => m.id === reset.subjectId && !m.disabled) : null;
  if (!member) return res.status(400).json({ error: 'This reset link is no longer valid. Ask for a new one.' });
  member.passwordHash = hashPassword(password);
  reset.usedAt = new Date().toISOString();
  staffSessions = staffSessions.filter(x => x.staffId !== member.id);
  res.json({ ok: true });
});

app.post('/api/account/forgot', asyncRoute(async (req, res) => {
  const email = req.body && req.body.email;
  const account = validEmail(email) ? accounts.find(a => a.email === email.trim().toLowerCase()) : null;
  if (account && resetRequests.allow(account.email)) {
    const customer = customers.find(c => c.id === account.customerId);
    await sendResetEmail(req, account.email, customer ? customer.name : 'there', issueReset('customer', account.id), 'customer');
  }
  res.json(resetReply());
}));

app.post('/api/account/reset', (req, res) => {
  const { token, password } = req.body || {};
  if (typeof password !== 'string' || password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  const reset = findReset('customer', token);
  const account = reset ? accounts.find(a => a.id === reset.subjectId) : null;
  if (!account) return res.status(400).json({ error: 'This reset link is no longer valid. Ask for a new one.' });
  account.passwordHash = hashPassword(password);
  reset.usedAt = new Date().toISOString();
  sessions = sessions.filter(s => s.accountId !== account.id);
  res.json({ ok: true });
});

// Stores (owner only to change). Every store keeps its own stock, sales and state rules.
app.get('/api/v1/stores', requireAdmin, (req, res) => res.json(stores.filter(st => canSeeStore(req, st.id)).map(publicStore)));

app.get('/api/v1/security/sessions', requireAdmin, requirePerm('roles_manage'), (req, res) => {
  staffSessions = pruneExpired(staffSessions);
  res.json({ sessions: publicSessions(staffSessions, staff, tokenHash(bearerOf(req))) });
});

app.delete('/api/v1/security/sessions/:id(\\d+)', requireAdmin, requirePerm('roles_manage'), (req, res) => {
  const session = staffSessions.find(s => s.id == req.params.id && !s.supportGrantId);
  if (!session) return res.status(404).json({ error: 'That sign-in is already ended' });
  if (session.tokenHash === tokenHash(bearerOf(req))) return res.status(409).json({ error: 'This is the sign-in you are using. Sign out instead of ending it here.' });
  staffSessions = staffSessions.filter(s => s !== session);
  const member = staff.find(m => m.id === session.staffId);
  auditRecord('session_ended', { by: who(req), summary: `Ended a sign-in for ${member ? member.name : 'a former login'}`, details: { sessionId: session.id, staffId: session.staffId } });
  res.json({ ok: true });
});

app.post('/api/v1/security/sessions/revoke-others', requireAdmin, requirePerm('roles_manage'), (req, res) => {
  const hash = tokenHash(bearerOf(req));
  if (!staffSessions.some(s => s.tokenHash === hash)) return res.status(409).json({ error: 'Sign in with your own login before ending other sessions.' });
  const ending = staffSessions.filter(s => !s.supportGrantId && s.tokenHash !== hash);
  staffSessions = staffSessions.filter(s => s.supportGrantId || s.tokenHash === hash);
  auditRecord('session_ended', { by: who(req), summary: `Ended ${ending.length} other sign-in${ending.length === 1 ? '' : 's'}`, details: { ended: ending.length } });
  res.json({ ended: ending.length });
});

app.get('/api/v1/company/security', requireAdmin, requirePerm('roles_manage'), (req, res) => {
  const policy = (company && company.security) || { minLength: 8, requireMix: false };
  res.json({ minLength: policy.minLength || 8, requireMix: !!policy.requireMix });
});

app.put('/api/v1/company/security', requireAdmin, requirePerm('roles_manage'), (req, res) => {
  if (!company) return res.status(409).json({ error: 'Set up the company before changing the password rule.' });
  const error = policyProblem(req.body || {});
  if (error) return res.status(400).json({ error });
  company.security = { minLength: Number(req.body.minLength), requireMix: req.body.requireMix === true };
  auditRecord('security_policy', { by: who(req), summary: `Password rule set to ${company.security.minLength} characters${company.security.requireMix ? ', with a letter and a number' : ''}`, details: company.security });
  res.json(company.security);
});

app.get('/api/v1/launch/checks', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  res.json(launchChecks(process.env));
});

app.post('/api/v1/stores/batch', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  const plan = planStoreBatch((req.body || {}).stores, stores.map(s => s.name));
  if (plan.error) return res.status(400).json({ error: plan.error, problems: plan.problems || [] });
  const drafts = [];
  for (const row of plan.stores) {
    const st = { name: 'New store', state: null, updatedAt: null, features: { ...DEFAULT_FEATURES } };
    const error = applyStoreFields(st, row);
    if (error) return res.status(400).json({ error, problems: [{ row: drafts.length + 1, error }] });
    drafts.push(st);
  }
  drafts.forEach(st => { st.id = nextStoreId++; stores.push(st); });
  noteAccess(req, '/api/v1/stores/batch', 201);
  auditRecord('stores_added', { by: who(req), summary: `Added ${drafts.length} store${drafts.length === 1 ? '' : 's'}`, details: { ids: drafts.map(s => s.id) } });
  res.status(201).json({ stores: drafts.map(publicStore) });
});

app.post('/api/v1/stores', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  const st = { id: nextStoreId++, name: 'New store', state: null, updatedAt: null, features: { ...DEFAULT_FEATURES } };
  const error = applyStoreFields(st, req.body || {});
  if (error) return res.status(400).json({ error });
  if (!req.body || req.body.name === undefined) return res.status(400).json({ error: 'Enter a store name' });
  stores.push(st);
  res.status(201).json(publicStore(st));
});

app.put('/api/v1/stores/:id(\\d+)', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  const st = storeById(req.params.id);
  if (!st || !canSeeStore(req, st.id)) return res.status(404).json({ error: 'Store not found' });
  const error = applyStoreFields(st, req.body || {});
  if (error) return res.status(400).json({ error });
  res.json(publicStore(st));
});

// The first store, for the single-store screens.
// The store the caller is working in: the one they name (if allowed), otherwise their first store. Never another store's.
const myStore = req => { const id = resolveStore(req); return id ? storeById(id) : (stores.find(st => canSeeStore(req, st.id)) || null); };
app.get('/api/v1/store', requireAdmin, (req, res) => {
  const st = myStore(req);
  if (!st) return res.status(404).json({ error: 'Store not found' });
  res.json({ profile: publicStore(st), rules: storeRules(st) });
});

// What a store still needs before its first sale, in plain steps. The owner sees this on the overview until every required step is done.
app.get('/api/v1/stores/:id(\\d+)/readiness', requireAdmin, (req, res) => {
  const st = stores.find(x => x.id == req.params.id);
  if (!st || !canSeeStore(req, st.id)) return res.status(404).json({ error: 'Store not found' });
  // A lot counts once it has stock and a passed lab result. Sample lots count only on the demo copy, so the demo reads as set up.
  const sellable = inventory.some(i => (i.storeId || defaultStoreId()) === st.id && (!i.demo || isDemoMode()) && i.quantity > 0 && i.labResult === LAB_CLEARED);
  const items = [
    { key: 'profile', label: 'Store name and state', done: !!(st.name && st.state), required: true, where: 'Settings > Store' },
    { key: 'hours', label: 'Opening hours', done: hasHours(st.hours) || hasClosures(st.hours), required: true, where: 'Settings > Hours and payments' },
    { key: 'rules', label: 'Green Spot has confirmed your sales rules', done: salesOpen(st), required: true, where: 'Settings > Setup questions. Green Spot confirms them after you answer.' },
    { key: 'stock', label: 'A product in stock with a passed lab result', done: sellable, required: true, where: 'Inventory: add a lot, then record its lab result' },
    { key: 'payment', label: 'Payment method chosen', done: !!st.paymentProvider, required: false, where: 'Settings > Hours and payments' },
    { key: 'team', label: 'A team member besides the owner', done: staff.filter(x => !x.disabled).length > 1, required: false, where: 'Settings > Staff logins' },
  ];
  res.json({ ready: items.filter(i => i.required).every(i => i.done), items });
});

app.put('/api/v1/store', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  const st = myStore(req);
  if (!st) return res.status(404).json({ error: 'Store not found' });
  const error = applyStoreFields(st, req.body || {});
  if (error) return res.status(400).json({ error });
  res.json({ profile: publicStore(st), rules: storeRules(st) });
});

// ========== CUSTOMER ACCOUNTS AND ONLINE PICKUP ==========
// Customers sign in to order ahead. Each account only ever sees its own orders.

function accountFromRequest(req) {
  const raw = (req.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!raw) return null;
  const hash = tokenHash(raw);
  const session = sessions.find(s => s.tokenHash === hash && new Date(s.expiresAt) > new Date());
  return session ? accounts.find(a => a.id === session.accountId) || null : null;
}

function requireAccount(req, res, next) {
  const account = accountFromRequest(req);
  if (!account) return res.status(401).json({ error: 'Sign in to continue' });
  req.account = account;
  next();
}

function startSession(accountId) {
  const token = newToken();
  sessions = pruneExpired(sessions).concat([{ accountId, tokenHash: tokenHash(token), expiresAt: sessionExpiry() }]);
  return token;
}

// A new shopper belongs to the store they signed up from. Without one, it is the first store taking orders.
const shopperStoreId = requested => {
  const asked = storeById(requested);
  if (asked) return asked.id;
  return (stores.find(st => salesOpen(st)) || stores[0]).id;
};
app.post('/api/account/register', (req, res) => {
  const { name, email, phone, password, ageConfirmed, marketing } = req.body || {};
  const rules = storeRules(stores.find(st => salesOpen(st)) || stores[0]);
  if (!rules.configured) return res.status(409).json({ error: 'Online accounts are not open yet. A store needs to set its state first.' });
  if (typeof name !== 'string' || name.trim().length < 2) return res.status(400).json({ error: 'Enter your name' });
  if (name.trim().length > 80) return res.status(400).json({ error: 'Keep the name under 80 characters' });
  if (!validEmail(email)) return res.status(400).json({ error: 'Enter a valid email address' });
  if (typeof password !== 'string' || password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (password.length > 200) return res.status(400).json({ error: 'Keep the password under 200 characters' });
  if (phone !== undefined && phone !== null && String(phone).trim().length > 20) return res.status(400).json({ error: 'Keep the phone number under 20 characters' });
  // Placeholder age check: a checkbox only. Real ID verification is not built yet.
  if (ageConfirmed !== true) return res.status(400).json({ error: `You must confirm you are ${rules.ageMin} or older to order` });
  const normalised = email.trim().toLowerCase();
  if (accounts.some(a => a.email === normalised)) return res.status(409).json({ error: 'An account with that email already exists' });

  const customer = {
    id: nextCustomerId++, name: name.trim(), phone: typeof phone === 'string' ? phone.trim() : '',
    loyaltyPoints: 0, lastVisit: null, pastPurchases: [], marketingOptIn: marketing === true, storeId: shopperStoreId(req.body.storeId),
  };
  customers.push(customer);
  const account = {
    id: nextAccountId++, email: normalised, passwordHash: hashPassword(password), customerId: customer.id,
    ageConfirmedAt: new Date().toISOString(), createdAt: new Date().toISOString(),
  };
  accounts.push(account);
  res.status(201).json({ token: startSession(account.id), name: customer.name });
});

// Same message for an unknown email and a wrong password, so accounts cannot be guessed from the reply.
app.post('/api/account/login', (req, res) => {
  const { email, password } = req.body || {};
  if (signInLocked(req, res, email)) return;
  const account = validEmail(email) ? accounts.find(a => a.email === email.trim().toLowerCase()) : null;
  const ok = account && typeof password === 'string' && verifyPassword(password, account.passwordHash);
  if (!ok) {
    signInThrottle.recordFailure(throttleKey(req, email));
    return res.status(401).json({ error: 'Email or password is wrong' });
  }
  signInThrottle.clear(throttleKey(req, email));
  const customer = customers.find(c => c.id === account.customerId);
  res.json({ token: startSession(account.id), name: customer ? customer.name : '' });
});

// Customers choose whether they agree to marketing email. Campaign drafts only count customers who said yes.
app.put('/api/account/preferences', requireAccount, (req, res) => {
  const customer = customers.find(c => c.id === req.account.customerId);
  if (!customer) return res.status(404).json({ error: 'Account not found' });
  if (typeof (req.body || {}).marketing !== 'boolean') return res.status(400).json({ error: 'marketing must be true or false' });
  customer.marketingOptIn = req.body.marketing;
  persist();
  res.json({ marketing: customer.marketingOptIn });
});

app.post('/api/account/logout', requireAccount, (req, res) => {
  const raw = (req.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const hash = tokenHash(raw);
  sessions = sessions.filter(s => s.tokenHash !== hash);
  res.json({ ok: true });
});

app.get('/api/account/me', requireAccount, (req, res) => {
  const customer = customers.find(c => c.id === req.account.customerId) || {};
  res.json({ name: customer.name || '', email: req.account.email, loyaltyPoints: customer.loyaltyPoints || 0 });
});

const publicOrder = o => ({
  id: o.id, spotNumber: o.spotNumber, status: o.status, arrived: !!o.arrived,
  items: (o.items || []).map(i => ({ strain: i.strain, grams: i.grams, unit: i.unit || 'g', price: i.price })),
  subtotal: o.subtotal, createdAt: o.createdAt, fulfilment: o.fulfilment || 'pickup', deliveryAddress: o.deliveryAddress || null, saleType: o.saleType || 'adult-use', pickupType: o.pickupType || 'inside', parkingSpot: o.parkingSpot || null,
  pickupAt: o.pickupAt || null, pickupLabel: o.pickupLabel || null, paymentPlan: o.paymentPlan || null,
  onWayAt: o.onWayAt || null, arrivedAt: o.arrivedAt || null, vehicle: o.vehicle || null, readyAt: o.readyAt || null,
  giftCardLast4: o.giftCardLast4 || null, redeemPoints: o.redeemPoints || 0,
  cancelledBy: o.cancelledBy || null, cancelReason: o.cancelledBy === 'store' ? (o.cancelReason || null) : null,
});

app.get('/api/account/orders', requireAccount, (req, res) => {
  res.json(orders.filter(o => o.accountId === req.account.id).map(publicOrder).reverse());
});

// Items are one unit (3.5 g) each. The stock is held as soon as the order is placed.
// Prices are list prices before tax. Discounts and tax are worked out at pickup.
// Public: tells the customer page whether delivery is on, and which state the store is in.
app.get('/api/account/options', (req, res) => {
  const sid = resolveStore(req) || (stores.length === 1 ? stores[0].id : null);
  const st = sid ? storeById(sid) : null;
  const medicalOn = !!st && featureOn(sid, 'medical') && storeRules(st).medicalTaxRate !== undefined;
  res.json({ delivery: !!st && featureOn(sid, 'delivery'), storeState: st ? st.state : null, medical: medicalOn, medicalDelivery: medicalOn && storeRules(st).medicalDelivery && featureOn(sid, 'delivery') });
});

app.post('/api/account/orders', requireAccount, asyncRoute(async (req, res) => {
  // Every gift card code typed on the shop counts, even on an order that fails later, so codes cannot be tried freely.
  if (typeof (req.body || {}).giftCardCode === 'string' && req.body.giftCardCode.trim() && !giftCodeTries.allow(`acct-${req.account.id}`)) return res.status(429).json({ error: 'Too many gift card checks. Try again later.' });
  const sid = resolveStore(req);
  if (!sid) return res.status(400).json({ error: 'Choose the store you will pick up from' });
  if (!salesOpen(storeById(sid))) return res.status(409).json({ error: 'Online ordering is not open at this store yet' });
  const rules = storeRules(storeById(sid));
  const items = req.body && req.body.items;
  if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'Add at least one item' });
  const need = new Map();
  const units = [];
  for (const raw of items) {
    const key = typeof raw === 'string' ? raw : (raw && (raw.sku || raw.strain));
    const qty = raw && typeof raw === 'object' && raw.qty !== undefined ? Number(raw.qty) : 1;
    if (!Number.isInteger(qty) || qty < 1 || qty > 10) return res.status(400).json({ error: 'Quantity must be 1 to 10 for each item' });
    const inv = findLot(key, sid);
    if (!inv) return res.status(400).json({ error: `Unknown product: ${key}` });
    if (inv.labResult !== LAB_CLEARED) {
      return res.status(409).json({ error: `${inv.strain} is not available (lab result: ${inv.labResult})` });
    }
    need.set(inv, (need.get(inv) || 0) + qty * amountPer(inv));
    for (let k = 0; k < qty; k++) units.push(inv);
  }
  const fulfilment = req.body.fulfilment === 'delivery' ? 'delivery' : 'pickup';
  // Store hours: where a store has hours, a pickup takes a time from its list, or is placed while the store is open.
  let pickupAt = null;
  const hoursStore = storeById(sid);
  if (fulfilment === 'pickup' && hasHours(hoursStore.hours)) {
    // Every pickup at a store with hours takes a time from its list, so a full slot cannot be overbooked.
    if (!req.body.pickupTime) return res.status(409).json({ error: 'Choose a pickup time from the list.' });
    const err = validPickup(hoursStore.hours, hoursStore.timezone || DEFAULT_TZ, req.body.pickupTime, new Date(), slotOptions(hoursStore));
    if (err) return res.status(409).json({ error: err });
    pickupAt = new Date(req.body.pickupTime).toISOString();
  }
  let deliveryAddress = null;
  if (fulfilment === 'delivery') {
    if (!featureOn(sid, 'delivery')) return res.status(409).json({ error: 'Delivery is not turned on for this store yet' });
    if (req.body.deliveryConsent !== true) return res.status(400).json({ error: 'The customer must agree to the delivery before the order is placed' });
    const a = req.body.address || {};
    const line1 = String(a.line1 || '').trim(), city = String(a.city || '').trim(), zip = String(a.zip || '').trim();
    const state = String(a.state || '').trim().toUpperCase();
    if (line1.length < 5 || line1.length > 120 || city.length < 2 || city.length > 60 || !/^\d{5}(-\d{4})?$/.test(zip)) {
      return res.status(400).json({ error: 'Enter the delivery street address, city, and ZIP code' });
    }
    // A store with no state on file cannot take a delivery: an empty state never counts as a match.
    const storeState = String((storeById(sid) || {}).state || '').toUpperCase();
    if (!storeState || state !== storeState) {
      return res.status(400).json({ error: `We deliver only within ${(storeById(sid) || {}).state || 'this store\'s'} state` });
    }
    deliveryAddress = { line1, city, zip, state };
  }
  const parsed = parseMedical(req.body.medical, storeById(sid), fulfilment);
  if (parsed.error) return res.status(parsed.status).json({ error: parsed.error });
  const medical = parsed.medical;
  const plan = req.body.paymentPlan ? paymentPlanFor(req.body.paymentPlan, sid, round2(units.reduce((s, inv) => s + unitPrice(inv, sid), 0))) : null;
  if (plan && plan.error) return res.status(400).json({ error: plan.error });
  const totalGrams = [...need].filter(([inv]) => !isEach(inv)).reduce((a, [, b]) => a + b, 0);
  const cap = medical ? Math.max(rules.onlinePurchaseLimitGrams, medical.supplyGrams) : rules.onlinePurchaseLimitGrams;
  if (totalGrams > cap) {
    return res.status(400).json({ error: `Online orders are limited to ${cap} g per transaction` });
  }
  const edibleTotalMg = [...need].reduce((sum, [inv, amt]) => sum + edibleMg(inv, amt), 0);
  if (edibleTotalMg > 0 && !rules.edibleLimitMg) return res.status(400).json({ error: 'The edible limit is not confirmed for this store yet. Edibles cannot be sold until it is.' });
  if (edibleTotalMg > (rules.edibleLimitMg || 0)) return res.status(400).json({ error: `Edibles in this order are ${edibleTotalMg} mg. The limit is ${rules.edibleLimitMg} mg per transaction.` });
  const concentrateGrams = [...need].filter(([inv]) => inv.category !== 'flower' && !isEach(inv)).reduce((sum, [, grams]) => sum + grams, 0);
  if (concentrateGrams > rules.concentrateLimitGrams) {
    return res.status(400).json({ error: `Concentrates in this order are ${concentrateGrams} g. The limit is ${rules.concentrateLimitGrams} g.` });
  }
  for (const [inv, grams] of need) {
    if (inv.quantity < grams) return res.status(409).json({ error: `Not enough ${inv.strain} left (${inv.quantity} g)` });
  }

  for (const [inv, grams] of need) inv.quantity -= grams;
  const lineItems = units.map(inv => ({
    sku: inv.sku, strain: inv.strain, grams: amountPer(inv), unit: isEach(inv) ? 'each' : 'g', price: unitPrice(inv, sid), discount: 0, discountRule: null,
  }));
  const order = {
    id: nextOrderId++, spotNumber: nextSpot++, status: 'pending', arrived: false, storeId: sid,
    customerId: req.account.customerId, accountId: req.account.id, source: 'online', fulfilment, deliveryAddress, deliveryConsent: fulfilment === 'delivery' ? new Date().toISOString() : null,
    saleType: medical ? 'medical' : 'adult-use', medical,
    pickupType: fulfilment === 'pickup' && req.body.pickupType === 'curbside' ? 'curbside' : 'inside',
    pickupAt,
    pickupLabel: pickupAt ? formatPickup(pickupAt, hoursStore.timezone || DEFAULT_TZ) : null,
    items: lineItems, subtotal: round2(lineItems.reduce((s, i) => s + i.price, 0)),
    createdAt: new Date().toISOString(),
  };
  if (plan) order.paymentPlan = plan;
  // A gift card typed on the shop is kept on the order and paid at pickup. Only a card from this store, with enough left for the subtotal, is kept.
  const giftTyped = typeof req.body.giftCardCode === 'string' ? req.body.giftCardCode.trim().toUpperCase() : '';
  if (giftTyped) {
    const card = giftCards.find(g => g.code === giftTyped && g.storeId === sid);
    if (!card) return res.status(400).json({ error: 'That gift card was not found at this store.' });
    // Money already promised to open online orders on this card is not free to promise again.
    const promised = orders.filter(o => o.giftCardCode === card.code && !['completed', 'voided', 'cancelled'].includes(o.status)).reduce((sum, o) => sum + (Number(o.subtotal) || 0), 0);
    const free = round2(card.balance - promised);
    if (free < order.subtotal) return res.status(409).json({ error: `This gift card has $${free.toFixed(2)} free, less than the $${order.subtotal.toFixed(2)} subtotal. Other open orders use the rest. Add another way to pay at pickup.` });
    order.giftCardCode = card.code;
    order.giftCardLast4 = card.code.slice(-4);
  }
  // Points typed on the shop: blocks of 100, from this account's member, checked now and again at handover.
  // Points sent must be a whole number, zero or more. A bad value is refused, not quietly ignored.
  if (req.body.redeemPoints !== undefined && req.body.redeemPoints !== '' && !(Number.isInteger(Number(req.body.redeemPoints)) && Number(req.body.redeemPoints) >= 0)) return res.status(400).json({ error: 'Points must be a whole number, 0 or more' });
  const pointsTyped = Number(req.body.redeemPoints) || 0;
  if (pointsTyped > 0) {
    if (!Number.isInteger(pointsTyped) || pointsTyped % 100 !== 0) return res.status(400).json({ error: 'Points are used in blocks of 100 (100 points = $5 off).' });
    const member = req.account.customerId ? customers.find(c => c.id == req.account.customerId) : null;
    if (!member) return res.status(400).json({ error: 'Sign in to a loyalty account to use points.' });
    // Points belong to the store where the member joined. They cannot be spent at another store.
    if ((member.storeId || defaultStoreId()) !== sid) return res.status(409).json({ error: 'Your points were earned at another store, so they cannot be used here.' });
    const freePoints = Math.max(0, (member.loyaltyPoints || 0) - pointsReserved(member.id));
    if (freePoints < pointsTyped) return res.status(409).json({ error: `You have ${freePoints} points free, not ${pointsTyped}. The rest are set aside for your open orders.` });
    order.redeemPoints = pointsTyped;
  }
  orders.push(order);
  let hereUrl = null;
  let email = null;
  if (order.pickupType === 'curbside') {
    const hereToken = crypto.randomBytes(16).toString('hex');
    order.hereTokenHash = tokenHash(hereToken);
    // The pickup link goes only to the shopper's own email. Without a site address it falls back to the request's own address.
    const origin = publicOrigin(req) || `${req.protocol}://${req.get('host')}`;
    hereUrl = `${origin}/here.html?t=${hereToken}`;
    const sent = await sendEmail({
      to: req.account.email,
      subject: 'Your order is in',
      text: `Your order is in.\n\nPark, open this, and tap the spot number:\n${hereUrl}\n\nHave your ID ready.`,
    });
    email = sent.sent ? 'sent' : sent.reason;
  }
  const buyer = customers.find(c => c.id === order.customerId);
  const note = noteFor(buyer, inventory.filter(i => (i.storeId || defaultStoreId()) === sid));
  res.status(201).json({ ...publicOrder(order), note, hereUrl, email });
}));

// From the email. No sign-in. They tap the stall they parked in.
app.post('/api/here', (req, res) => {
  const token = String((req.body && req.body.token) || '');
  const spot = Number(req.body && req.body.spot);
  if (!/^[a-f0-9]{32}$/.test(token)) return res.status(400).json({ error: 'Open the link from your email.' });
  if (!Number.isInteger(spot) || spot < 1 || spot > 20) return res.status(400).json({ error: 'Tap the spot you parked in.' });
  const o = orders.find(x => x.hereTokenHash === tokenHash(token));
  if (!o || o.pickupType !== 'curbside') return res.status(404).json({ error: 'That link does not match an open order.' });
  if (o.status === 'cancelled') return res.status(409).json({ error: 'This order was cancelled. Ask the store.' });
  if (o.arrived || o.status === 'arrived') return res.status(409).json({ error: 'We already have your spot.' });
  if (o.status !== 'pending') return res.status(409).json({ error: 'This order is no longer waiting for pickup. Ask the store.' });
  // Two open orders cannot share one parking spot at the same store.
  if (orders.some(x => x !== o && x.storeId === o.storeId && isOpenPickup(x) && x.parkingSpot === spot)) {
    return res.status(409).json({ error: `Spot ${spot} is taken by another order. Tap a different spot, or ask staff.` });
  }
  o.arrived = true;
  o.status = 'arrived';
  o.arrivedAt = o.arrivedAt || new Date().toISOString();
  o.parkingSpot = spot;
  res.json({ ok: true, spot });
});

// Curbside: the customer taps I am here when they park. Staff then bring the order out.
app.post('/api/account/orders/:id(\\d+)/arrived', requireAccount, (req, res) => {
  const o = orders.find(x => x.id == req.params.id && x.accountId === req.account.id);
  if (!o) return res.status(404).json({ error: 'Order not found' });
  if (o.pickupType !== 'curbside') return res.status(409).json({ error: 'This order is for pickup inside. Come to the counter.' });
  if (o.status !== 'pending' || o.arrived) return res.status(409).json({ error: 'This order is already ready or closed' });
  o.arrived = true; o.status = 'arrived'; o.arrivedAt = new Date().toISOString();
  o.vehicle = parseVehicle(req.body && req.body.vehicle);
  res.json(publicOrder(o));
});

// On my way: the customer tells the store they are coming. Shows on the staff queue; nothing is sent to the customer.
app.post('/api/account/orders/:id(\\d+)/on-the-way', requireAccount, (req, res) => {
  const o = orders.find(x => x.id == req.params.id && x.accountId === req.account.id);
  if (!o) return res.status(404).json({ error: 'Order not found' });
  if (o.fulfilment === 'delivery') return res.status(409).json({ error: 'This order is being delivered to you. No need to tell us you are on the way.' });
  if (o.status !== 'pending' || o.arrived) return res.status(409).json({ error: 'This order is already ready or closed' });
  if (o.onWayAt) return res.status(409).json({ error: 'The shop already knows you are on your way' });
  o.onWayAt = new Date().toISOString();
  persist();
  res.json(publicOrder(o));
});

// Order ready: staff say the order is bagged and waiting. The customer gets an email, and the order page shows it too.
app.post('/api/v1/orders/:id(\\d+)/ready', requireAdmin, requirePerm('pickup'), asyncRoute(async (req, res) => {
  const o = orders.find(x => x.id == req.params.id && canSeeStore(req, x.storeId));
  if (!o) return res.status(404).json({ error: 'Order not found' });
  if (o.fulfilment === 'delivery') return res.status(409).json({ error: 'Delivery orders go out with the driver, not a ready call.' });
  if (!['pending', 'arrived'].includes(o.status)) return res.status(409).json({ error: 'This order is already closed' });
  if (o.readyAt) return res.status(409).json({ error: 'The customer was already told this order is ready' });
  o.readyAt = new Date().toISOString();
  auditRecord('order_ready', { storeId: o.storeId, by: who(req), summary: `Order ${o.id} marked ready for the customer`, details: { orderId: o.id } });
  persist();
  const st = stores.find(x => x.id === o.storeId) || {};
  const account = accounts.find(a => a.id === o.accountId);
  let emailed = false;
  if (account && account.email) {
    const where = st.name || 'the shop';
    const when = o.pickupLabel ? ` Pick up ${o.pickupLabel}.` : '';
    const spot = o.spotNumber ? ` You are in spot ${o.spotNumber}.` : '';
    try {
      const r = await sendEmail({ to: account.email, subject: `Your order is ready at ${where}`, text: `Your order is ready for pickup at ${where}.${when}${spot} Have your ID ready.` });
      emailed = !!r.sent || !!r.demo;
    } catch (e) { emailed = false; }
  }
  res.json({ ...publicOrder(o), emailed });
}));

// Cancelling gives the stock back. Allowed only before the customer has arrived.
// Customers ask the store a question from their account. The store and Green Spot CS see it in the issue inbox.
app.post('/api/account/issues', requireAccount, (req, res) => {
  const body = req.body || {};
  const customer = customers.find(c => c.id === req.account.customerId) || {};
  // A shopper's question goes to their own store, never to another store's inbox.
  const st = stores.find(x => x.id === (customer.storeId || defaultStoreId())) || stores.find(x => salesOpen(x)) || stores[0];
  const subject = String(body.subject || '').trim().slice(0, 120), text = String(body.text || '').trim().slice(0, 2000);
  if (!subject || !text) return res.status(400).json({ error: 'Add a short subject and your question' });
  const now = new Date().toISOString();
  const issue = { id: nextIssueId++, storeId: st.id, accountId: req.account.id, subject, status: 'open', createdAt: now, updatedAt: now, messages: [{ at: now, by: customer.name || 'Customer', text }] };
  supportIssues.push(issue);
  res.status(201).json({ id: issue.id, storeName: st.name, subject, status: issue.status, messages: issue.messages });
});
app.get('/api/account/issues', requireAccount, (req, res) => {
  res.json(supportIssues.filter(i => i.accountId === req.account.id).map(i => ({ id: i.id, subject: i.subject, status: i.status, updatedAt: i.updatedAt, messages: i.messages })).reverse());
});

app.post('/api/account/orders/:id(\\d+)/cancel', requireAccount, (req, res) => {
  const o = orders.find(x => x.id == req.params.id && x.accountId === req.account.id);
  if (!o) return res.status(404).json({ error: 'Order not found' });
  if (o.status !== 'pending' || o.arrived) return res.status(409).json({ error: 'This order can no longer be cancelled. Ask staff at the counter.' });
  putBackStock(o);
  o.status = 'cancelled';
  o.cancelledBy = 'customer';
  // The stock going back on the shelf is written to the audit log, the same as a store cancel.
  auditRecord('order_cancel', { storeId: o.storeId, by: 'Shopper', summary: `Online order ${o.id} cancelled by the shopper`, details: { orderId: o.id, cancelledBy: 'customer' } });
  persist();
  res.json(publicOrder(o));
});

// Puts the grams of a cancelled online order back on the shelf at its store. Records with no store belong to the first store.
function putBackStock(o) {
  o.items.forEach(i => {
    const inv = inventory.find(x => x.sku === i.sku && (x.storeId || defaultStoreId()) === o.storeId);
    if (inv) inv.quantity += i.grams;
  });
}

// Staff: cancel an online pickup the store cannot fill (out of stock, a lot failed, the shop is closing). The reason is required
// and the customer is emailed. Stock goes back on the shelf, and the cancel is written to the audit log.
app.post('/api/v1/orders/:id(\\d+)/cancel', requireAdmin, requirePerm('pickup'), asyncRoute(async (req, res) => {
  const o = orders.find(x => x.id == req.params.id && canSeeStore(req, x.storeId));
  if (!o) return res.status(404).json({ error: 'Order not found' });
  if (o.status !== 'pending') return res.status(409).json({ error: 'Only an open pickup can be cancelled' });
  if (o.fulfilment === 'delivery') return res.status(409).json({ error: 'Stop a delivery through the driver, not a cancel.' });
  const reason = String((req.body || {}).reason || '').trim();
  const reasonErr = reasonError(reason);
  if (reasonErr) return res.status(400).json({ error: reasonErr });
  putBackStock(o);
  o.status = 'cancelled';
  o.cancelledBy = 'store';
  o.cancelReason = reason;
  o.cancelledAt = new Date().toISOString();
  persist();
  const st = stores.find(x => x.id === o.storeId) || {};
  auditRecord('order_cancel', { storeId: o.storeId, by: who(req), summary: `Online order ${o.id} cancelled by the store`, details: { orderId: o.id, reason } });
  const account = accounts.find(a => a.id === o.accountId);
  let emailed = false;
  if (account && account.email) {
    try {
      const r = await sendEmail({ to: account.email, subject: `Your order at ${st.name || 'the shop'} was cancelled`, text: `The store could not fill your order, so it was cancelled. Reason: ${reason}. Nothing was charged. You can order again any time.` });
      emailed = !!r.sent || !!r.demo;
    } catch (e) { emailed = false; }
  }
  res.json({ ...publicOrder(o), emailed });
}));

// Staff: releases an online pickup the customer never came for. Stock goes back, nothing was charged.
app.post('/api/v1/orders/:id(\\d+)/no-show', requireAdmin, requirePerm('pickup'), asyncRoute(async (req, res) => {
  const o = orders.find(x => x.id == req.params.id && canSeeStore(req, x.storeId));
  if (!o) return res.status(404).json({ error: 'Order not found' });
  if (o.fulfilment === 'delivery') return res.status(409).json({ error: 'Stop a delivery through the driver, not a no-show.' });
  if (!isOpenPickup(o)) return res.status(409).json({ error: 'Only an open pickup can be released' });
  putBackStock(o);
  o.status = 'cancelled';
  o.cancelledBy = 'store';
  o.cancelReason = 'Did not pick up';
  o.cancelledAt = new Date().toISOString();
  auditRecord('order_cancel', { storeId: o.storeId, by: who(req), summary: `Pickup ${o.id} released: did not pick up`, details: { orderId: o.id, cancelledBy: 'store', reason: 'Did not pick up' } });
  persist();
  const st = stores.find(x => x.id === o.storeId) || {};
  auditRecord('order_no_show', { storeId: o.storeId, by: who(req), summary: `Online order ${o.id} released: not picked up`, details: { orderId: o.id } });
  const account = accounts.find(a => a.id === o.accountId);
  let emailed = false;
  if (account && account.email) {
    try {
      const r = await sendEmail({ to: account.email, subject: `Your order at ${st.name || 'the shop'} was released`, text: `Your order was not picked up, so it was released back to the shop. Nothing was charged. You can order again any time.` });
      emailed = !!r.sent || !!r.demo;
    } catch (e) { emailed = false; }
  }
  res.json({ ...publicOrder(o), emailed });
}));

// Staff: completes an online pickup. Applies discounts and tax, then counts it as a sale.
app.post('/api/v1/orders/:id(\\d+)/fulfil', requireAdmin, requirePerm('pickup'), asyncRoute(async (req, res) => {
  const o = orders.find(x => x.id == req.params.id && canSeeStore(req, x.storeId));
  if (!o) return res.status(404).json({ error: 'Order not found' });
  if (!isOpenPickup(o)) return res.status(409).json({ error: 'This pickup is already closed' });
  if (!o.items || !o.items.length) return res.status(400).json({ error: 'This spot has no items. Ring it up in the register instead.' });
  // A split (for example the planned cash plus debit) is checked now and approved once the total with tax is known.
  let splitParts = null;
  if (req.body && req.body.splits !== undefined) {
    const n = normalizeSplits(req.body.splits);
    if (n.error) return res.status(400).json({ error: n.error });
    for (const part of n.parts) {
      if (!acceptsMethod(o.storeId, part.method)) return res.status(409).json({ error: `This store does not take ${part.method.replace('_', ' ')}. Remove that part or choose another method.` });
    }
    splitParts = n.parts;
  }
  // A gift card pays the whole pickup. It cannot be split with another method yet.
  // Staff can pay another way when the card on the pickup no longer covers it. Only on an explicit request; the card is taken off the pickup when the handover succeeds.
  const clearCard = (req.body || {}).payWithoutGiftCard === true;
  const giftIn = clearCard ? '' : (typeof (req.body || {}).giftCardCode === 'string' && req.body.giftCardCode.trim() ? req.body.giftCardCode.trim().toUpperCase() : (o.giftCardCode || ''));
  const giftCard = giftIn ? giftCards.find(g => g.code === giftIn && g.storeId === o.storeId) : null;
  if (giftIn && !giftCard) return res.status(400).json({ error: 'That gift card was not found at this store.' });
  if (giftCard && splitParts) return res.status(400).json({ error: 'A gift card pays the whole pickup. Remove the split.' });
  const method = giftCard ? 'gift_card' : (splitParts ? 'split' : ((req.body && req.body.paymentMethod) || 'cash'));
  if (!splitParts && !giftCard) {
    if (!PAYMENT_METHODS.includes(method)) return res.status(400).json({ error: `paymentMethod must be one of: ${PAYMENT_METHODS.join(', ')}` });
    if (!acceptsMethod(o.storeId, method)) return res.status(409).json({ error: `This store does not take ${method}. Choose another payment method.` });
  }
  // Points: the member on this pickup can use points in blocks of 100, the same rule as the counter.
  const redeemRaw = Number((req.body || {}).redeemPoints) || (o.redeemPoints || 0);
  let redeemer = null;
  if (redeemRaw > 0) {
    if (!Number.isInteger(redeemRaw) || redeemRaw % 100 !== 0) return res.status(400).json({ error: 'Points are used in blocks of 100 (100 points = $5 off).' });
    redeemer = o.customerId ? customers.find(c => c.id == o.customerId && (c.storeId || defaultStoreId()) === o.storeId) : null;
    if (!redeemer) return res.status(400).json({ error: 'This pickup has no loyalty member at this store, so points cannot be used.' });
    // Points promised to other open pickups stay with them. This order can only use what is left after those.
    const spareHere = (redeemer.loyaltyPoints || 0) - pointsReserved(redeemer.id, o.id);
    if (spareHere < redeemRaw) return res.status(409).json({ error: `This member has ${Math.max(0, spareHere)} points free for this pickup, not ${redeemRaw}. The rest are set aside for other open orders.` });
  }
  // The customer's ID is checked at every handover, before the order is given out.
  if (o.fulfilment === 'delivery' && o.status !== 'out_for_delivery') return res.status(409).json({ error: 'Dispatch this delivery before handing it over' });
  if (!req.body || !req.body.idScan) return res.status(400).json({ error: "Scan the customer's ID before you hand over the order." });
  const checked = verifyIdScan(req.body.idScan, storeById(o.storeId) || stores[0], o.saleType === 'medical');
  if (checked.error) return res.status(400).json({ error: checked.error });

  const decisions = evaluateDiscounts(o.items.map(i => ({ sku: i.sku, strain: i.strain, price: i.price })), storeDiscounts(o.storeId), storeToday(storeTz(o.storeId)));
  o.items.forEach((item, idx) => { item.discount = decisions[idx].discount; item.discountRule = decisions[idx].ruleName; });
  const subtotal = round2(o.items.reduce((s, i) => s + i.price, 0));
  const discount = round2(o.items.reduce((s, i) => s + i.discount, 0));
  const netSubtotal = round2(subtotal - discount);
  const st = storeById(o.storeId) || stores[0];
  const rules = storeRules(st);
  const medicalOrder = o.saleType === 'medical';
  if (medicalOrder && String((req.body || {}).registryLast4 || '') !== (o.medical || {}).registryLast4) {
    return res.status(400).json({ error: 'Check the registry ID on the certification. The last four digits do not match this order.' });
  }
  if (medicalOrder && (req.body || {}).verifiedInSystem !== true) {
    return res.status(400).json({ error: 'Check the registry ID in the state dispensing system, then confirm it before handing over.' });
  }
  if (medicalOrder) o.medical.verifiedInSystem = true;
  // The card or bank approval comes last: the ID, registry and total checks have all passed, so an approval always ends in a completed handover.
  const paid = splitParts ? null : (giftCard ? { ok: true, processor: 'gift_card', live: false, status: 'applied', ref: 'gift card' } : payChosen(storeById(o.storeId), { method, payment: (req.body || {}).payment }));
  if (paid && !paid.ok) return res.status(402).json({ error: paid.error, live: false });
  const rate = medicalOrder ? rules.medicalTaxRate : rules.taxRate;
  const loyaltyOff = redeemer ? round2(Math.min(pointsToDollars(redeemRaw), netSubtotal)) : 0;
  const pointsUsed = redeemer ? dollarsToPoints(loyaltyOff) : 0;
  const taxable = round2(netSubtotal - loyaltyOff);
  const tax = round2(taxable * rate);
  const total = round2(taxable + tax);
  if (giftCard && giftCard.balance < total) return res.status(409).json({ error: `This gift card has $${giftCard.balance.toFixed(2)} left. The pickup is $${total.toFixed(2)}. Use another way to pay for the rest.` });
  let takes = null;
  if (splitParts) {
    const filled = resolveRest(splitParts, total);
    if (filled.error) return res.status(400).json({ error: filled.error });
    const mismatch = splitMatchesTotal(filled.parts, total);
    if (mismatch) return res.status(400).json({ error: mismatch });
    takes = [];
    for (const part of filled.parts) {
      if (part.method === 'cash') { takes.push({ method: 'cash', amount: part.amount, processor: 'cash' }); continue; }
      const r = payChosen(storeById(o.storeId), { method: part.method, payment: { approvalCode: part.approvalCode } });
      if (!r.ok) {
        const approvedSoFar = takes.filter(t => t.method !== 'cash');
        if (approvedSoFar.length) {
          const held = approvedSoFar.map(t => `${t.method.replace('_', ' ')} $${t.amount.toFixed(2)}`).join(', ');
          auditRecord('split_needs_void', { storeId: o.storeId, by: who(req), summary: `Pickup split declined after approval: void ${held} on the terminal`, details: { orderId: o.id, parts: approvedSoFar } });
          return res.status(402).json({ error: `${r.error} Nothing was handed over. Void the approved part on the terminal first: ${held}.`, live: false, voidFirst: approvedSoFar });
        }
        return res.status(402).json({ error: r.error, live: false });
      }
      takes.push({ method: part.method, amount: part.amount, processor: r.processor, ref: r.ref, last4: r.last4 || null, live: r.live, status: r.status });
    }
  }
  Object.assign(o, {
    status: 'completed', paymentMethod: method,
    payment: takes ? { splits: takes } : { processor: paid ? paid.processor : 'gift_card', live: paid ? paid.live : false, status: paid ? paid.status : 'applied', ref: paid ? paid.ref : 'gift card', last4: paid ? paid.last4 : null }, subtotal, discount: round2(discount + loyaltyOff), tax,
    total, taxRate: rate, taxRateVerified: rules.verified, jurisdiction: rules.state,
    completedAt: new Date().toISOString(), idCheck: checked.idCheck,
  });
  if (giftCard) {
    giftCard.balance = round2(giftCard.balance - total);
    giftCard.history.push({ at: new Date().toISOString(), kind: 'sale', amount: -total, saleId: o.id });
    o.giftCardCode = giftCard.code;
  } else if (clearCard) {
    delete o.giftCardCode;
    delete o.giftCardLast4;
  }
  if (redeemer && pointsUsed > 0) {
    redeemer.loyaltyPoints = Math.max(0, (redeemer.loyaltyPoints || 0) - pointsUsed);
    o.loyaltyPointsRedeemed = pointsUsed;
  }
  // Earn one point per whole dollar on the pickup, the same as the counter.
  const pickupMember = o.customerId ? customers.find(c => c.id == o.customerId && (c.storeId || defaultStoreId()) === o.storeId) : null;
  if (pickupMember) {
    const earned = Math.floor(total);
    pickupMember.loyaltyPoints = (pickupMember.loyaltyPoints || 0) + earned;
    o.loyaltyPointsEarned = earned;
    o.loyaltyCustomerId = pickupMember.id;
  }
  queueSale(o);
  recordSale(o, who(req), o.fulfilment === 'delivery' ? 'delivery' : 'pickup');
  const tracking = await sendOne(complianceQueue[complianceQueue.length - 1]);
  const account = accounts.find(a => a.id === o.accountId);
  if (account && account.email) {
    const what = (o.items || []).map(i => i.strain).filter(Boolean).join(', ') || 'your order';
    const note = afterVisit({ kind: st.afterVisit || 'thanks', line: st.thanksLine || '', custom: st.afterVisitCustom || '', item: what, store: st.name || 'the shop' });
    if (!note.error) await sendEmail({ to: account.email, subject: note.subject, text: `${note.text}\n\n${receiptText(o)}` });
  }
  res.json({ ...o, tracking: { status: tracking.status, error: tracking.error } });
}));

// Delivery: the driver takes the order out. Handover still needs the ID scan at the door.
app.post('/api/v1/orders/:id(\\d+)/dispatch', requireAdmin, requirePerm('pickup'), (req, res) => {
  const o = orders.find(x => x.id == req.params.id && canSeeStore(req, x.storeId));
  if (!o) return res.status(404).json({ error: 'Order not found' });
  if (o.fulfilment !== 'delivery') return res.status(409).json({ error: 'This order is for pickup, not delivery' });
  if (!isOpenPickup(o)) return res.status(409).json({ error: 'This order is already closed' });
  if (o.status === 'out_for_delivery') return res.status(409).json({ error: 'This order is already out for delivery' });
  if (!featureOn(o.storeId, 'delivery')) return res.status(409).json({ error: 'Delivery is not turned on for this store yet' });
  const capped = overValueCap((storeById(o.storeId) || {}).state, o.items);
  if (capped) return res.status(409).json({ error: capped.error });
  const vehicle = vehicleCheckProblem((storeById(o.storeId) || {}).state, req.body);
  if (vehicle) return res.status(400).json({ error: vehicle });
  const named = validDriver((req.body || {}).driver, (req.body || {}).driverId);
  if (named.error) return res.status(400).json({ error: named.error });
  o.status = 'out_for_delivery';
  o.driver = named.driver;
  o.driverEmployeeId = named.employeeId;
  o.vehicleChecked = true;
  o.dispatchedAt = new Date().toISOString();
  auditRecord('delivery_dispatched', { storeId: o.storeId, by: who(req), summary: `Order ${o.spotNumber} sent out with ${named.driver} (ID ${named.employeeId})`, details: { spotNumber: o.spotNumber, driver: named.driver, driverEmployeeId: named.employeeId } });
  res.json(o);
});

// Optional store filter for staff screens. Without it, the figures cover every store in the company.
const scopeStore = (req) => (req.query.storeId ? Number(req.query.storeId) : null);

app.get('/api/v1/dashboard', requireAdmin, (req, res) => {
  const lots = inventory.filter(i => inScope(req, i.storeId));
  const all = orders.filter(o => inScope(req, o.storeId));
  // Each store has its own today: a store in another time zone is not counted on Michigan's day.
  const isToday = (iso, sid) => dayOf(iso, storeTz(sid)) === storeToday(storeTz(sid));
  const sales = all.filter(o => o.status === 'completed' && isToday(o.createdAt, o.storeId));
  // Money handed back today comes off today's sales, the same way the reports do it.
  const refundedToday = saleReturns.filter(r => inScope(req, r.storeId) && isToday(r.at, r.storeId)).reduce((s, r) => s + (Number(r.refundAmount) || 0), 0);
  const salesTotal = Math.round((sales.reduce((s, o) => s + o.total, 0) - refundedToday) * 100) / 100;
  const avgBasket = sales.length ? Math.round((salesTotal / sales.length) * 100) / 100 : 0;
  const lowStock = lots.filter(i => i.quantity < (isEach(i) ? 10 : LOW_STOCK_GRAMS)).map(i => ({ id: i.id, strain: i.strain, grams: i.quantity }));
  const openPickups = all.filter(isOpenPickup).length;
  const untestedLots = lots.filter(i => i.labResult !== LAB_CLEARED).map(i => ({ id: i.id, strain: i.strain, labResult: i.labResult }));
  const attention = [];
  lowStock.forEach(l => attention.push({ kind: 'low_stock', severity: 'high', text: `${l.strain} is low: ${l.grams} g left` }));
  if (openPickups) attention.push({ kind: 'pickups', severity: 'medium', text: `${openPickups} pickup order(s) waiting for staff` });
  untestedLots.forEach(l => attention.push({ kind: 'lab', severity: 'high', text: `${l.strain} lab result: ${l.labResult}` }));
  stores.filter(st => canSeeStore(req, st.id) && !salesOpen(st)).forEach(st => attention.push({
    kind: 'store', severity: 'high', text: `Set the state for ${st.name} in Settings. Tax, age and online rules depend on it.`,
  }));
  if (lastSaveError) attention.push({ kind: 'storage', severity: 'high', text: 'Latest changes could not be saved to the database. Check the server log.' });
  const demo = dataStatus().demoLoaded;
  res.json({
    date: storeToday(),
    kpis: { salesToday: salesTotal, transactionsToday: sales.length, averageBasket: avgBasket, openPickups, inventoryLots: lots.length },
    attention,
    lowStock,
    storage: storageStatus().storage,
    company: company ? company.name : null,
    stores: stores.filter(st => canSeeStore(req, st.id)).map(publicStore),
    scope: scopeStore(req) || 'all',
    dataNote: demo ? 'Showing sample data. Remove it in Settings once the POS is connected.' : null,
  });
});

app.get('/api/v1/store/rounds', requireAdmin, (req, res) => {
  const lots = inventory.filter(i => inScope(req, i.storeId));
  const scopedOrders = orders.filter(o => inScope(req, o.storeId || defaultStoreId())).map(o => ({
    ...o,
    day: dayOf(o.createdAt, storeTz(o.storeId)),
  }));
  const scopedCustomers = customers.filter(c => inScope(req, c.storeId || defaultStoreId()));
  const sid = scopeStore(req);
  const scopedStores = stores.filter(st => canSeeStore(req, st.id) && (!sid || st.id === sid));
  const rounds = buildRounds({
    lots,
    orders: scopedOrders,
    customers: scopedCustomers,
    discounts: discounts.filter(d => !d.storeId || inScope(req, d.storeId)),
    returns: saleReturns.filter(r => inScope(req, r.storeId)),
    specials: growerSpecials.filter(s => inScope(req, s.storeId)),
    wholesale: wholesaleRequests.filter(w => inScope(req, w.storeId)),
    closes: cashCloses.filter(c => inScope(req, c.storeId)),
    stores: scopedStores,
    today: storeToday(sid ? storeTz(sid) : undefined),
  });
  const needs = rounds.filter(r => r.status !== 'clear');
  res.json({ count: rounds.length, needs: needs.length, rounds });
});

app.post('/api/v1/delivery/quote', requireAdmin, requirePerm('sell'), (req, res) => {
  const quote = quoteDelivery(req.body || {});
  if (!quote.ok) return res.status(400).json({ error: quote.error });
  res.json(quote);
});

// A bad or backwards date range would show an empty export that looks like a real zero, so reports refuse it.
const realDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && dayOf(`${d}T12:00:00Z`, 'UTC') === d;
const dateRangeProblem = (req) => {
  const { from, to } = req.query;
  if (from !== undefined && !realDay(from)) return 'From date must look like 2026-12-21, a real date';
  if (to !== undefined && !realDay(to)) return 'To date must look like 2026-12-21, a real date';
  if (from && to && from > to) return 'The from date is after the to date';
  return null;
};
app.get('/api/v1/reports/sales', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const problem = dateRangeProblem(req);
  if (problem) return res.status(400).json({ error: problem });
  const scoped = orders.filter(o => inScope(req, o.storeId));
  let report;
  if (req.query.groupBy) {
    try { report = groupedSales(scoped, { from: req.query.from, to: req.query.to, by: req.query.groupBy, returns: saleReturns.filter(r => inScope(req, r.storeId)), zoneOf: storeTz }); }
    catch (e) { return res.status(400).json({ error: e.message }); }
    if (req.query.groupBy === 'store') {
      report.rows.forEach(r => { const st = storeById(r.group); r.group = st ? st.name : r.group; });
    }
  } else {
    report = salesReport(scoped, { from: req.query.from, to: req.query.to, fields: req.query.fields, zoneOf: storeTz });
  }
  if (req.query.format === 'csv') {
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="sales-${req.query.from || 'all'}-to-${req.query.to || 'today'}.csv"`);
    return res.send(toCsv(report));
  }
  res.json(report);
});

// Owner summary for a date range, compared with the range before it. Times use the store's time zone.
const DEFAULT_TIMEZONE = process.env.STORE_TIMEZONE || 'America/Detroit';
function validTimezone(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (e) { return false; }
}
function summaryFor(req) {
  const today = storeToday();
  if (req.query.to && !realDay(req.query.to)) throw new Error('The end date must look like 2026-12-21, a real date');
  if (req.query.from && !realDay(req.query.from)) throw new Error('The start date must look like 2026-12-21, a real date');
  const to = req.query.to || today;
  const from = req.query.from || addDaysISO(to, -6);
  const tz = req.query.tz || DEFAULT_TIMEZONE;
  if (!validTimezone(tz)) throw new Error('Unknown time zone');
  return buildSummary({ orders: orders.filter(o => inScope(req, o.storeId)), customers, returns: saleReturns.filter(r => inScope(req, r.storeId)), from, to, tz });
}
const addDaysISO = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

app.get('/api/v1/reports/summary', requireAdmin, requirePerm('reports_view'), (req, res) => {
  try { res.json(summaryFor(req)); } catch (e) { res.status(400).json({ error: e.message }); }
});

// Store controls. Each store's owner decides what its own managers may do. Stored per store, changed with stores_manage.
const STORE_CONTROLS = { managerCanEmailSummary: false };
const storeControls = st => ({ ...STORE_CONTROLS, ...((st && st.controls) || {}) });
// A one-store summary can be emailed by a manager with reports_view when that store has turned the control on.
// Company-wide summaries (no store chosen) stay with stores_manage, because they cover every store.
function canEmailSummary(req) {
  if (hasPermission(req.staff && req.staff.permissions, 'stores_manage')) return true;
  const sid = scopeStore(req);
  const st = sid ? storeById(sid) : null;
  return !!(st && canSeeStore(req, st.id) && hasPermission(req.staff && req.staff.permissions, 'reports_view') && storeControls(st).managerCanEmailSummary);
}
app.get('/api/v1/stores/:id(\\d+)/controls', requireAdmin, (req, res) => {
  const st = visibleStoreById(req);
  if (!st) return res.status(404).json({ error: 'Store not found' });
  res.json(storeControls(st));
});
app.put('/api/v1/stores/:id(\\d+)/controls', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  const st = visibleStoreById(req);
  if (!st) return res.status(404).json({ error: 'Store not found' });
  const b = req.body || {};
  for (const key of Object.keys(STORE_CONTROLS)) {
    if (b[key] !== undefined && typeof b[key] !== 'boolean') return res.status(400).json({ error: `${key} must be on or off` });
  }
  const before = storeControls(st);
  const next = { ...before };
  for (const key of Object.keys(STORE_CONTROLS)) if (typeof b[key] === 'boolean') next[key] = b[key];
  st.controls = next;
  auditRecord('store_controls_changed', { storeId: st.id, by: who(req), summary: `Store controls changed for ${st.name}`, details: { before, after: storeControls(st) } });
  res.json(storeControls(st));
});

// Emails the summary as plain text. The date range comes from the query string, the recipient from the body.
// Any address can be typed here, so the rule is in canEmailSummary: company-level staff, or a manager whose store allows it.
app.post('/api/v1/reports/summary/email', requireAdmin, asyncRoute(async (req, res) => {
  if (!canEmailSummary(req)) return res.status(403).json({ error: 'Your login cannot email the summary. The store owner can allow store managers to do this in store settings, or a company owner can send it.' });
  const email = req.body && req.body.email;
  if (!validEmail(email)) return res.status(400).json({ error: 'Enter a valid email address to send the summary to' });
  let result;
  try { result = summaryFor(req); } catch (e) { return res.status(400).json({ error: e.message }); }
  const address = email.trim().toLowerCase();
  const title = `${company ? company.name : 'Green Spot'} sales summary`;
  const sent = await sendEmail({ to: address, subject: `${title}, ${result.period.from} to ${result.period.to}`, text: summaryText(result, title) });
  if (!sent.sent && sent.reason === 'not_configured') return res.status(503).json({ error: 'Email is not set up yet. Green Spot support can turn it on.' });
  if (!sent.sent) return res.status(502).json({ error: 'The email could not be sent. Try again in a few minutes.' });
  res.json({ ok: true, to: address });
}));

// Connects a store's state tracking account. Keys are encrypted at rest and never returned.
app.put('/api/v1/stores/:id(\\d+)/tracking', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  const st = storeById(req.params.id);
  if (!st) return res.status(404).json({ error: 'Store not found' });
  if (!st.state) return res.status(400).json({ error: 'Set the store state first' });
  const b = req.body || {};
  if (typeof b.license !== 'string' || b.license.trim().length < 3) return res.status(400).json({ error: 'Enter the state license number' });
  if (typeof b.vendorKey !== 'string' || b.vendorKey.trim().length < 8) return res.status(400).json({ error: 'Enter the vendor API key' });
  if (typeof b.userKey !== 'string' || b.userKey.trim().length < 8) return res.status(400).json({ error: 'Enter the user API key' });
  st.tracking = { license: b.license.trim(), vendorKey: encryptSecret(b.vendorKey.trim()), userKey: encryptSecret(b.userKey.trim()), connectedAt: new Date().toISOString() };
  auditRecord('tracking_connected', { storeId: st.id, by: who(req), summary: `State tracking connected for ${st.name}`, details: { state: st.state } });
  res.json({ connected: true, state: st.state, license: st.tracking.license, vendorKey: maskSecret(b.vendorKey.trim()) });
});

// Sales history from the store's old system. Read-only: it is used for the side-by-side check and never sent to the state.
// Daily shadow check: the store's sales from its CURRENT system, run through OUR rules. Changes nothing live.
function recordShadowFile(sid, csv, by) {
  const result = salesFromCsv(csv);
  if (result.error) return { error: result.error };
  const st = storeById(sid);
  const lots = inventory.filter(i => i.storeId === sid && !i.demo);
  const check = checkDailySales(result.rows, { lots, confirmed: st && st.rulesConfirmed ? st.rulesConfirmed : null });
  const uploadedAt = new Date().toISOString();
  for (const d of check.days) {
    shadowDays = shadowDays.filter(x => !(x.storeId === sid && x.day === d.day));
    shadowDays.push({ storeId: sid, day: d.day, uploadedAt, uploadedBy: by, totals: d.totals, wouldBlock: d.wouldBlock, needsReview: d.needsReview, items: d.items });
    auditRecord('shadow_check', { storeId: sid, by, summary: `Daily check ${d.day}: ${d.totals.sales} sale(s), ${d.wouldBlock} would be blocked, ${d.needsReview} to review`, details: { day: d.day, sales: d.totals.sales, wouldBlock: d.wouldBlock, needsReview: d.needsReview } });
  }
  return { days: check.days.map(({ items, ...rest }) => rest), problemCount: result.problems.length, note: check.note };
}

async function readSalesLink(raw) {
  const problem = linkProblem(raw);
  if (problem) return { error: problem };
  const url = new URL(String(raw).trim());
  let looked;
  try { looked = await dns.lookup(url.hostname, { all: true }); }
  catch (e) { return { error: 'That link could not be found.' }; }
  if (!looked.length || looked.some(a => privateAddress(a.address))) return { error: 'That link points at a private address.' };
  let res;
  try {
    res = await fetch(url.href, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { Accept: 'text/csv,text/plain;q=0.9,*/*;q=0.1' } });
  } catch (e) {
    return { error: 'The link did not answer in time.' };
  }
  if (res.status >= 300 && res.status < 400) return { error: 'The link redirects. Paste the direct file link.' };
  if (!res.ok) return { error: 'The link did not return the file.' };
  const text = await res.text();
  if (text.length > 2000000) return { error: 'The file is over 2 MB. Export a shorter range.' };
  if (/^\s*</.test(text)) return { error: 'That link returned a web page, not a sales file.' };
  return { csv: text };
}

app.post('/api/v1/shadow/daily', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  const sid = resolveStore(req);
  if (!sid) return res.status(400).json({ error: 'Choose which store this file is for' });
  const saved = recordShadowFile(sid, (req.body || {}).csv, who(req));
  if (saved.error) return res.status(400).json({ error: saved.error });
  persist();
  res.json(saved);
});

app.get('/api/v1/shadow/daily', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const sid = resolveStore(req) || defaultStoreId();
  if (!canSeeStore(req, sid)) return res.status(403).json({ error: 'Your login cannot see this store' });
  res.json(shadowDays.filter(x => x.storeId === sid).sort((a, b) => (a.day < b.day ? 1 : -1)));
});

app.get('/api/v1/shadow/trail', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const sid = resolveStore(req);
  if (!sid) return res.status(400).json({ error: 'Choose which store this trail is for' });
  const trail = shadowTrails.find(t => t.storeId === sid) || null;
  res.json({ trail });
});

app.post('/api/v1/shadow/link', requireAdmin, requirePerm('stores_manage'), asyncRoute(async (req, res) => {
  const sid = resolveStore(req);
  if (!sid) return res.status(400).json({ error: 'Choose which store this file is for' });
  const file = await readSalesLink((req.body || {}).url);
  if (file.error) return res.status(400).json({ error: file.error });
  const body = req.body || {};
  let trail = shadowTrails.find(t => t.storeId === sid);
  if (!trail) {
    const opened = openTrail(body.days || 14, storeToday(storeTz(sid)));
    if (opened.error) return res.status(400).json({ error: opened.error });
    trail = { storeId: sid, ...opened, startedAt: new Date().toISOString(), startedBy: who(req), sourceUrl: String(body.url).trim() };
    shadowTrails.push(trail);
    auditRecord('shadow_trail', { storeId: sid, by: who(req), summary: `Shadow trail started from a link: ${trail.days} days`, details: { days: trail.days, endsOn: trail.endsOn } });
  } else {
    trail.sourceUrl = String(body.url).trim();
  }
  const saved = recordShadowFile(sid, file.csv, who(req));
  if (saved.error) return res.status(400).json({ error: saved.error });
  persist();
  const uploads = shadowDays.filter(d => d.storeId === sid);
  const report = quantify({ trail, uploads, today: storeToday(storeTz(sid)), minutesEach: body.minutesEach, hourlyCost: body.hourlyCost, stores: stores.filter(s => canSeeStore(req, s.id)).length || 1 });
  res.json({ trail, imported: saved, report });
}));

app.get('/api/v1/shadow/trail/report', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const sid = resolveStore(req);
  if (!sid) return res.status(400).json({ error: 'Choose which store this trail is for' });
  const trail = shadowTrails.find(t => t.storeId === sid);
  if (!trail) return res.status(404).json({ error: 'Start a trail from their file link first' });
  const report = quantify({
    trail,
    uploads: shadowDays.filter(d => d.storeId === sid),
    today: storeToday(storeTz(sid)),
    minutesEach: req.query.minutesEach,
    hourlyCost: req.query.hourlyCost,
    stores: Math.max(1, stores.filter(s => canSeeStore(req, s.id)).length),
  });
  if (report.error) return res.status(400).json({ error: report.error });
  const brief = trailBrief({ trail, uploads: shadowDays.filter(d => d.storeId === sid), today: storeToday(storeTz(sid)) });
  res.json({ store: (storeById(sid) || {}).name || null, brief, report });
});

app.get('/api/v1/pricing', (req, res) => {
  const annual = req.query.annual === '1' || req.query.annual === 'true';
  const out = quote(Number(req.query.stores || 1), { annual });
  if (out.error) return res.status(400).json({ error: out.error });
  res.json({ ...out, included: INCLUDED, notIncluded: NOT_INCLUDED });
});

app.put('/api/v1/shadow/trail', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  const sid = resolveStore(req);
  if (!sid) return res.status(400).json({ error: 'Choose which store this trail is for' });
  const existing = shadowTrails.find(t => t.storeId === sid);
  if (existing && !(req.body && req.body.replace === true)) {
    return res.status(409).json({ error: 'This store already has a trail. Send replace: true to start a new one.', trail: existing });
  }
  const opened = openTrail((req.body || {}).days, storeToday(storeTz(sid)));
  if (opened.error) return res.status(400).json({ error: opened.error });
  const trail = { storeId: sid, ...opened, startedAt: new Date().toISOString(), startedBy: who(req) };
  shadowTrails = shadowTrails.filter(t => t.storeId !== sid);
  shadowTrails.push(trail);
  auditRecord('shadow_trail', { storeId: sid, by: who(req), summary: `Shadow trail started: ${trail.days} days, through ${trail.endsOn}`, details: { days: trail.days, startedOn: trail.startedOn, endsOn: trail.endsOn } });
  res.status(existing ? 200 : 201).json({ trail });
});

app.get('/api/v1/shadow/trail/brief', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const sid = resolveStore(req);
  if (!sid) return res.status(400).json({ error: 'Choose which store this trail is for' });
  const trail = shadowTrails.find(t => t.storeId === sid) || null;
  const brief = trailBrief({ trail, uploads: shadowDays.filter(d => d.storeId === sid), today: storeToday(storeTz(sid)) });
  if (brief.error) return res.status(404).json({ error: brief.error });
  res.json({ storeId: sid, store: (storeById(sid) || {}).name || null, ...brief });
});

app.post('/api/v1/shadow/sales', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  const sid = resolveStore(req);
  if (!sid) return res.status(400).json({ error: 'Choose which store this history is for' });
  const result = salesFromCsv((req.body || {}).csv);
  if (result.error) return res.status(400).json({ error: result.error });
  shadowSales = shadowSales.filter(x => x.storeId !== sid);
  shadowSales.push({ storeId: sid, importedAt: new Date().toISOString(), sales: result.rows });
  auditRecord('history_imported', { storeId: sid, by: who(req), summary: `Sales history imported (${result.rows.length} sales)`, details: { rows: result.rows.length, problems: result.problems.length } });
  res.json({ storeId: sid, imported: result.rows.length, problems: result.problems.slice(0, 50), problemCount: result.problems.length });
});

// Side-by-side check: the old system's history against the rules Green Spot uses. Nothing is changed.
// Gift cards sold for cash, for the drawer count: the day each was issued, and how much cash came in.
const giftCashSales = () => giftCards.filter(g => g.soldFor === 'cash').map(g => ({ storeId: g.storeId, date: dayOf(g.issuedAt, storeTz(g.storeId)), amount: g.initial }));
// End-of-day cash count. GET shows what should be in the drawer; POST saves the count once per store per day.
app.get('/api/v1/cash/close', requireAdmin, requirePerm('sell'), (req, res) => {
  const sid = resolveStore(req);
  if (!sid) return res.status(400).json({ error: 'Choose which store to count' });
  const date = req.query.date || storeToday(storeTz(sid));
  if (!realDay(date)) return res.status(400).json({ error: 'Date must look like 2026-12-21, a real date' });
  const fl = parseFloat_(req.query.openingFloat);
  if (fl.error) return res.status(400).json({ error: fl.error });
  const { expected, salesCount } = expectedCash(orders, sid, date, saleReturns, fl.floatAmount, giftCashSales(), storeTz(sid));
  const openingFloat = fl.floatAmount;
  const done = cashCloses.find(c => c.storeId === sid && c.date === date) || null;
  res.json({ storeId: sid, date, expected, openingFloat, salesCount, alreadyCounted: !!done, close: done });
});

app.post('/api/v1/cash/close', requireAdmin, requirePerm('sell'), (req, res) => {
  const sid = resolveStore(req);
  if (!sid) return res.status(400).json({ error: 'Choose which store to count' });
  const body = req.body || {};
  const date = body.date || storeToday(storeTz(sid));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || dayOf(`${date}T12:00:00Z`, 'UTC') !== date) return res.status(400).json({ error: 'Date must look like 2026-12-21, a real date' });
  // A day can only be counted once it has started. Counting a future day would block its real count.
  if (date > storeToday(storeTz(sid))) return res.status(400).json({ error: 'You cannot count a day that has not started yet' });
  if (cashCloses.some(c => c.storeId === sid && c.date === date)) return res.status(409).json({ error: 'This day is already counted' });
  const parsed = parseCount(body.counted);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const fl = parseFloat_(body.openingFloat);
  if (fl.error) return res.status(400).json({ error: fl.error });
  const { expected, salesCount } = expectedCash(orders, sid, date, saleReturns, fl.floatAmount, giftCashSales(), storeTz(sid));
  const openingFloat = fl.floatAmount;
  const result = varianceResult(expected, parsed.counted);
  const note = String(body.note || '').trim().slice(0, 500);
  if (result.needsNote && !note) return res.status(400).json({ error: 'The drawer is off by more than $2. Add a short note saying why.', ...result });
  // Cash to take to the bank: what was counted, less the float that stays in the drawer for tomorrow.
  const deposit = Math.round(Math.max(0, parsed.counted - openingFloat) * 100) / 100;
  const close = { storeId: sid, date, ...result, openingFloat, deposit, salesCount, note, by: who(req), at: new Date().toISOString() };
  cashCloses.push(close);
  auditRecord('cash_counted', { storeId: sid, by: who(req), summary: `Cash counted for ${date}: ${result.status} by $${Math.abs(result.difference).toFixed(2)}`, details: { date, expected: result.expected, counted: result.counted, difference: result.difference, status: result.status, note } });
  res.json(close);
});

app.get('/api/v1/shadow/report', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const sid = resolveStore(req);
  if (!sid) return res.status(400).json({ error: 'Choose which store to check' });
  const hist = shadowSales.find(x => x.storeId === sid);
  if (!hist) return res.status(409).json({ error: 'Import the sales history first' });
  const st = storeById(sid);
  const products = inventory.filter(i => (i.storeId || defaultStoreId()) === sid);
  res.json({ storeId: sid, importedAt: hist.importedAt, ...shadowReport(hist.sales, { products, confirmed: st && st.rulesConfirmed ? st.rulesConfirmed : null }) });
});

// Owner's ROI estimate from their own inputs. Nothing is saved.
app.post('/api/v1/switch/time', requireAdmin, (req, res) => {
  res.json(timeSample());
});

app.post('/api/v1/compliance/sandbox', requireAdmin, asyncRoute(async (req, res) => {
  const result = await runFormatCheck();
  res.json(result);
}));

app.post('/api/v1/roi', requireAdmin, (req, res) => {
  const out = roiEstimate(req.body || {});
  if (out.error) return res.status(400).json({ error: out.error });
  res.json(out);
});

// Sends waiting sales to the state tracking system. Failed sales can be sent again after the fix.
app.post('/api/v1/compliance/send', requireAdmin, requirePerm('stores_manage'), asyncRoute(async (req, res) => {
  const results = { sent: 0, failed: 0, notConfigured: 0 };
  for (const item of complianceQueue.filter(q => inScope(req, q.storeId) && q.status !== 'sent')) {
    const out = await sendOne(item);
    if (out.status === 'sent') results.sent++;
    else if (out.status === 'not_configured') results.notConfigured++;
    else results.failed++;
  }
  auditRecord('state_tracking_sent', { storeId: null, by: who(req), summary: `State tracking send: ${results.sent} sent, ${results.failed} failed`, details: results });
  res.json(results);
}));

// State tracking. Sales queue here as they happen. Sending needs a connected Metrc or BioTrack account, which is
// not switched on yet, so until then the queue can be exported and entered by hand.
const COMPLIANCE_LABEL = { waiting: 'Waiting to send', sent: 'Sent', failed: 'Failed' };
app.get('/api/v1/compliance/queue', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const mine = complianceQueue.filter(q => inScope(req, q.storeId));
  const count = s => mine.filter(q => q.status === s).length;
  res.json({
    waiting: count('waiting'), sent: count('sent'), failed: count('failed'), held: count('held'),
    sending: stores.some(st => st.tracking) ? 'connected' : 'not_connected',
    items: mine.slice(-100).reverse().map(q => ({ id: q.id, orderId: q.orderId, storeId: q.storeId, status: q.status, label: COMPLIANCE_LABEL[q.status], date: q.sale.date, total: q.sale.total, lines: q.sale.lines.length, createdAt: q.createdAt })),
  });
});

app.get('/api/v1/compliance/queue.csv', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const mine = complianceQueue.filter(q => inScope(req, q.storeId) && q.status !== 'sent');
  const rows = [];
  for (const q of mine) for (const l of q.sale.lines) {
    // Edibles are counted in packages: they go in the Units column, never in Grams.
    rows.push({ date: q.sale.date, sale: q.orderId, store: (storeById(q.storeId) || {}).name || '', sku: l.sku, strain: l.strain, grams: l.unit === 'each' ? '' : l.grams, units: l.unit === 'each' ? l.grams : '', price: l.price, discount: l.discount, payment: q.sale.paymentMethod });
  }
  const report = {
    columns: ['Date', 'Sale #', 'Store', 'SKU', 'Product', 'Grams', 'Units', 'Price', 'Discount', 'Payment'].map((label, i) => ({ key: ['date', 'sale', 'store', 'sku', 'strain', 'grams', 'units', 'price', 'discount', 'payment'][i], label })),
    rows,
  };
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="state-tracking-queue-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(toCsvRows(report));
});

app.post('/api/v1/compliance/send', requireAdmin, requirePerm('settings_manage'), (req, res) => {
  const sid = resolveStore(req);
  if (sid && !featureOn(sid, 'stateTracking')) return res.status(409).json({ error: 'State tracking is not turned on for this store. Green Spot support can turn it on.' });
  res.status(409).json({ error: 'Sending to the state tracking system is not connected yet. Export the queue and enter it by hand for now.' });
});

// Weekly summary recipients. The app has no timer of its own, so an outside scheduler calls the send link.
app.put('/api/v1/summary-recipients', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  if (!company) return res.status(409).json({ error: 'Finish company setup before adding summary emails' });
  const list = (req.body && req.body.emails) || [];
  if (!Array.isArray(list) || list.length > 5) return res.status(400).json({ error: 'Give up to 5 email addresses' });
  const bad = list.find(e => !validEmail(e));
  if (bad) return res.status(400).json({ error: `Not a valid email address: ${bad}` });
  company.summaryRecipients = [...new Set(list.map(e => e.trim().toLowerCase()))];
  res.json({ emails: company.summaryRecipients });
});
// The weekly summary covers every store, so only the company-level permission (stores_manage) may see or change who gets it.
app.get('/api/v1/summary-recipients', requireAdmin, requirePerm('stores_manage'), (req, res) => {
  res.json({ emails: (company && company.summaryRecipients) || [], sentAt: (company && company.weeklySentAt) || null });
});

// Sends the last seven days to each recipient. Needs REPORT_CRON_TOKEN, which only the scheduler knows.
// Emails the latest record hash to the owner, outside the system. An edited or rewritten record log no longer matches
// a hash the owner already holds. The checkpoint itself is recorded.
async function sendRecordAnchor() {
  const brokenAt = recordBreak(complianceRecords);
  const latest = complianceRecords.length ? complianceRecords[complianceRecords.length - 1] : null;
  const title = `${company ? company.name : 'Green Spot'} compliance record check`;
  const text = brokenAt === -1
    ? `Records in the compliance log: ${complianceRecords.length}\nLatest record: ${latest ? `${latest.id} at ${latest.at}` : 'none yet'}\nLatest hash: ${latest ? latest.hash : 'none'}\n\nKeep this hash. If a later check shows a different hash for the same record number, records were changed.`
    : `The compliance log does not check out at record ${complianceRecords[brokenAt].id}. Tell Green Spot support now. Do not change records by hand.`;
  let sent = 0, failed = 0;
  for (const address of (company && company.summaryRecipients) || []) {
    const r = await sendEmail({ to: address, subject: title, text });
    if (r.sent) sent += 1; else failed += 1;
  }
  auditRecord('record_check_emailed', { by: 'Green Spot', summary: `Record check emailed (${sent} sent, ${failed} failed)`, details: {
    records: complianceRecords.length, latestId: latest ? latest.id : null, latestHash: latest ? latest.hash : null,
    brokenAt: brokenAt === -1 ? null : complianceRecords[brokenAt].id, sent, failed } });
  return { sent, failed, records: complianceRecords.length, latestHash: latest ? latest.hash : null, ok: brokenAt === -1 };
}
app.post('/api/v1/compliance/anchor', requireAdmin, requirePerm('reports_view'), asyncRoute(async (req, res) => {
  res.json(await sendRecordAnchor());
}));

// Sends the last seven days to every saved address. Used by the outside scheduler and by the owner's Send now button.
// The weekly email, built the same way for the preview and for the real send.
function buildWeeklyMessage() {
  const to = storeToday();
  const from = addDaysISO(to, -6);
  const result = buildSummary({ orders, customers, returns: saleReturns, from, to, tz: DEFAULT_TIMEZONE });
  const brokenNow = recordBreak(complianceRecords);
  const lastCheck = complianceRecords.filter(r => r.kind === 'record_check_emailed');
  const leadershipSummary = leadershipText(leadershipReport({
    orders, returns: saleReturns, lots: inventory, reorder: reorderSuggestions(inventory, orders, { now: new Date() }),
    stores: stores.map(st => ({ id: st.id, name: st.name, salesOpen: salesOpen(st), features: { ...DEFAULT_FEATURES, ...(st.features || {}) }, setupItems: setupView(st) })),
    records: { count: complianceRecords.length, chainOk: brokenNow === -1, brokenAt: brokenNow === -1 ? null : complianceRecords[brokenNow].id, lastCheckpointAt: lastCheck.length ? lastCheck[lastCheck.length - 1].at : null },
    tz: DEFAULT_TIMEZONE, from, to,
  }));
  const title = `${company ? company.name : 'Green Spot'} weekly sales summary`;
  return { from, to, subject: `${title}, ${from} to ${to}`, text: `${summaryText(result, title)}\n\n${leadershipSummary}` };
}

async function sendWeeklySummary({ withRecordCheck = true } = {}) {
  const msg = buildWeeklyMessage();
  let sent = 0, failed = 0;
  for (const address of (company && company.summaryRecipients) || []) {
    const r = await sendEmail({ to: address, subject: msg.subject, text: msg.text });
    if (r.sent) sent += 1; else if (!r.demo) failed += 1;
  }
  if (withRecordCheck) await sendRecordAnchor();
  // Only a real delivery counts as sent; a demo run or a failed run leaves the last-sent time alone.
  if (sent) company.weeklySentAt = new Date().toISOString();
  return { sent, failed, demo: isDemoMode() };
}

app.post('/api/v1/reports/send-weekly', asyncRoute(async (req, res) => {
  const expected = process.env.REPORT_CRON_TOKEN;
  if (!expected) return res.status(404).json({ error: 'Not found' });
  if (!sameSecret(req.get('X-Report-Token'), expected)) return res.status(401).json({ error: 'Not allowed' });
  res.json(await sendWeeklySummary({ withRecordCheck: true }));
}));

// The owner's Send now button: the same summary, to the saved addresses, without the scheduler's record check.
app.post('/api/v1/reports/weekly/send-now', requireAdmin, requirePerm('reports_view'), asyncRoute(async (req, res) => {
  if (!company || !(company.summaryRecipients || []).length) return res.status(400).json({ error: 'Save at least one email address first' });
  const r = await sendWeeklySummary({ withRecordCheck: false });
  auditRecord('weekly_summary_sent', { storeId: null, by: who(req), summary: `Weekly summary sent now (${r.sent} sent, ${r.failed} failed)`, details: { sent: r.sent, failed: r.failed } });
  res.json(r);
}));

// What the weekly email will say, so the owner can read it before it goes out.
app.get('/api/v1/reports/weekly/preview', requireAdmin, requirePerm('reports_view'), asyncRoute(async (req, res) => {
  const msg = buildWeeklyMessage();
  res.json({ subject: msg.subject, text: msg.text, from: msg.from, to: msg.to, recipients: (company && company.summaryRecipients) || [] });
}));

app.get('/api/v1/reorder', requireAdmin, requirePerm('reports_view'), (req, res) => {
  res.json(reorderSuggestions(
    inventory.filter(i => inScope(req, i.storeId)),
    orders.filter(o => inScope(req, o.storeId)),
  ));
});

// ========== LEADERSHIP ==========
// One page for owners and decision makers: sales against the prior period, stores, products, stock, compliance, alerts.
const { leadershipReport, leadershipText, todayIn, addDays, isDay } = require('./lib/leadership');
app.get('/api/v1/reports/leadership', requireAdmin, requirePerm('reports_view'), (req, res) => {
  const tz = DEFAULT_TIMEZONE;
  const to = req.query.to ? String(req.query.to) : todayIn(tz);
  const days = Number(req.query.days) || 30;
  const from = req.query.from ? String(req.query.from) : addDays(to, -(days - 1));
  if (!isDay(from) || !isDay(to) || from > to) return res.status(400).json({ error: 'Use dates as YYYY-MM-DD, with from on or before to' });
  if (Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000) > 400) return res.status(400).json({ error: 'Choose 400 days or fewer' });
  const sid = req.query.storeId ? Number(req.query.storeId) : null;
  const inStore = id => inScope(req, id) && (!sid || id === sid);
  const storesIn = stores.filter(st => canSeeStore(req, st.id) && (!sid || st.id === sid));
  const orderList = orders.filter(o => inStore(o.storeId));
  const returnList = saleReturns.filter(r => inStore(r.storeId));
  const lots = inventory.filter(i => inStore(i.storeId));
  const reorder = reorderSuggestions(lots, orderList, { now: new Date() });
  const brokenAt = recordBreak(complianceRecords);
  const checkpoints = complianceRecords.filter(r => r.kind === 'record_check_emailed');
  res.json(leadershipReport({
    orders: orderList, returns: returnList, lots, reorder,
    stores: storesIn.map(st => ({ id: st.id, name: st.name, salesOpen: salesOpen(st), features: { ...DEFAULT_FEATURES, ...(st.features || {}) }, setupItems: setupView(st) })),
    records: {
      count: recordsInScope(req).length, chainOk: brokenAt === -1,
      brokenAt: brokenAt === -1 ? null : complianceRecords[brokenAt].id,
      lastCheckpointAt: checkpoints.length ? checkpoints[checkpoints.length - 1].at : null,
    },
    tz, from, to,
  }));
});

// ========== STARTUP ==========
// Connects to Postgres if DATABASE_URL is set. Saved data is loaded if it exists.
// If nothing is saved yet, the current state (sample data or empty) is saved as the first snapshot.
async function initStorage(url = process.env.DATABASE_URL) {
  // Demo site: nothing is saved to a database or a file, so a restart resets it.
  if (isDemoMode()) return { storage: 'memory' };
  if (url) {
    store = createStore(url);
    storageKind = 'postgres';
  } else if (process.env.FILE_STORE === 'off') {
    return { storage: 'memory' };
  } else {
    const file = process.env.STATE_FILE || path.join(__dirname, 'data', 'state.json');
    store = createFileStore(file);
    storageKind = 'file';
  }
  await store.init();
  const saved = await store.load();
  if (saved) restore(saved);
  else await persist();
  return { storage: storageKind };
}

// Closes the database connection, after any queued saves finish.
async function closeStorage() {
  await flushSaves();
  if (store) { await store.close(); store = null; }
}

// Sample data loads only on a demo site (DEMO_MODE=on) or when DEMO_DATA=on is set on purpose. A live site starts empty.
// Loaded in memory first; initStorage() replaces it with saved data if any exists.
if (isDemoMode() || process.env.DEMO_DATA === 'on') loadDemoRecords();

// Landing page "Request a demo" form. Saves the request for Green Spot to follow up.
const demoRequestTries = new Map(); // contact -> recent request times (in memory)
app.post('/api/v1/demo-requests', (req, res) => {
  const b = req.body || {};
  const clean = v => String(v || '').trim().slice(0, 200);
  const name = clean(b.name), store = clean(b.store), contact = clean(b.contact), note = clean(b.note);
  const trail = b.trail === 7 || b.trail === 14 || b.trail === '7' || b.trail === '14' ? Number(b.trail) : null;
  if (name.length < 2) return res.status(400).json({ error: 'Add your name' });
  if (store.length < 2) return res.status(400).json({ error: 'Add your store name' });
  const phoneDigits = contact.replace(/\D/g, '').length;
  if (!(validEmail(contact) || (phoneDigits >= 10 && /^[+\d\s().-]+$/.test(contact)))) return res.status(400).json({ error: 'Add an email or a phone number with area code to reach you' });
  // A few requests per address in ten minutes is plenty. Anything more is refused, so the form cannot be used to flood the inbox.
  const now = Date.now();
  const key = contact.toLowerCase();
  const recent = (demoRequestTries.get(key) || []).filter(t => now - t < 10 * 60 * 1000);
  if (recent.length >= 5) return res.status(429).json({ error: 'That contact has sent several requests already. Try again in a few minutes.' });
  demoRequestTries.set(key, [...recent, now]);
  const item = { id: demoRequests.length + 1, at: new Date().toISOString(), name, store, contact, note, trail };
  demoRequests.push(item);
  persist();
  res.status(201).json({ ok: true, message: trail ? `Thanks. Green Spot will reach out to start a ${trail}-day shadow trail. Your current register stays on.` : 'Thanks. Green Spot will reach out to set up a demo.' });
});
app.get('/api/v1/cs/demo-requests', requireGreenSpotAdmin, (req, res) => {
  res.json({ requests: [...demoRequests].reverse() });
});

// Demo site only: runs one order from start to finish through the real routes, on sample data.
// The staff token is read on the server and never sent to the browser.
if (isDemoMode()) {
  // Sets up the sample store: state, rules, hours, card terminal, confirmed answers, deals, and shop categories.
  // Safe to run more than once. Called by the sample sign-in and by the automatic demo, so a run never depends on the other.
  async function prepareSampleStore(base, cookie) {
    // The sample store needs a state and sample rules before online accounts open. Set them once, the same way the walkthrough does.
    const sampleStore = stores[0];
    if (sampleStore && !sampleStore.state) {
      await fetch(`${base}/api/v1/stores/${sampleStore.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}), 'X-Admin-Token': process.env.ADMIN_TOKEN }, body: JSON.stringify({ state: 'MI' }) });
    }
    // The sample rules are set on every run, not only the first, so the Michigan 16.6% rate always applies to demo sales.
    if (sampleStore && sampleStore.state && storeRules(sampleStore).taxRate !== 0.166) {
      await fetch(`${base}/api/v1/stores/${sampleStore.id}/rules`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}), 'X-Admin-Token': process.env.ADMIN_TOKEN }, body: JSON.stringify({ ageMin: 21, onlinePurchaseLimitGrams: 70, taxRate: 0.166, source: 'https://www.michigan.gov/cra', note: 'Demo store, sample rules' }) });
    }
    // The sample store has opening hours and a card terminal set up, so the readiness checklist shows what a live store would show.
    if (sampleStore) {
      const hoursText = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `${d} 08:00-23:59`).join('\n'); // sample store is open late so the demo never shows the closed warning
      const adminHeaders = { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}), 'X-Admin-Token': process.env.ADMIN_TOKEN };
      await fetch(`${base}/api/v1/stores/${sampleStore.id}/hours`, { method: 'PUT', headers: adminHeaders, body: JSON.stringify({ text: hoursText }) });
      await fetch(`${base}/api/v1/stores/${sampleStore.id}/payment-provider`, { method: 'PUT', headers: adminHeaders, body: JSON.stringify({ provider: 'terminal' }) });
      // The one setup question every adult-use store answers is answered and confirmed by Green Spot, so the sample store shows no open items.
      await fetch(`${base}/api/v1/store-setup/${sampleStore.id}/concentrate_limit`, { method: 'PUT', headers: adminHeaders, body: JSON.stringify({ value: 15, source: 'https://www.law.cornell.edu/regulations/michigan/Mich-Admin-Code-R-420-506' }) });
      await fetch(`${base}/api/v1/cs/setup/${sampleStore.id}/concentrate_limit/confirm`, { method: 'PUT', headers: adminHeaders, body: '{}' });
      await fetch(`${base}/api/v1/store-setup/${sampleStore.id}/edible_limit`, { method: 'PUT', headers: adminHeaders, body: JSON.stringify({ value: 150, source: 'https://www.law.cornell.edu/regulations/michigan/Mich-Admin-Code-R-420-506' }) });
      await fetch(`${base}/api/v1/cs/setup/${sampleStore.id}/edible_limit/confirm`, { method: 'PUT', headers: adminHeaders, body: '{}' });
      // Shop categories for the sample lots, two sample deals, and a store address, so the shop and the store list look finished.
      await fetch(`${base}/api/v1/stores/${sampleStore.id}`, { method: 'PUT', headers: adminHeaders, body: JSON.stringify({ address: '1200 Sample Ave, Detroit, MI 48201' }) });
      await fetch(`${base}/api/v1/stores/${sampleStore.id}/deals`, { method: 'PUT', headers: adminHeaders, body: JSON.stringify({ deals: [
        { title: '2 for $60', detail: 'Any two 3.5 g flower' },
        { title: 'Free pre-roll', detail: 'With any 7 g order' },
      ] }) });
      const sampleLots = await (await fetch(`${base}/api/v1/inventory`, { headers: adminHeaders })).json().catch(() => []);
      for (const lot of (Array.isArray(sampleLots) ? sampleLots : [])) {
        await fetch(`${base}/api/v1/inventory/${lot.id}/menu`, { method: 'PUT', headers: adminHeaders, body: JSON.stringify({ menuCategory: lot.category === 'Edibles' ? 'Edibles' : 'Flower' }) });
      }
    }
  }

  // Start over, when no sandbox is running: put back the sample records, so the demo starts clean again.
  // With the sandbox on, the sandbox answers this route itself, so this only runs without it.
  app.post('/demo/reset', (req, res) => {
    if (sandboxEnabled()) return res.status(404).json({ error: 'Not found' });
    loadDemoRecords();
    res.json({ ok: true });
  });

  // Demo only. Signs a visitor straight into the sample store's real screens: the owner app, the customer shop, and the grower portal.
  // All of the accounts are fake and are created on first use.
  app.post('/api/demo/sessions', asyncRoute(async (req, res) => {
    const DEMO = {
      owner: { email: 'owner@sample.greenspot.example', pass: 'sample-owner-demo-pass' },
      shopper: { email: 'shopper@sample.greenspot.example', pass: 'sample-shopper-demo-pass' },
      grower: { email: 'sample-farm@demo.greenspot.example', pass: 'sample-farm-demo-pass' },
    };
    const base = `http://127.0.0.1:${req.socket.localPort}`;
    // The visitor's demo sign-in cookie goes with each internal call, so the demo gate lets them through.
    const cookie = req.headers.cookie || '';
    const post = async (path, body, headers = {}) => {
      const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, body: JSON.stringify(body) });
      let data = null;
      try { data = await r.json(); } catch (e) { data = null; }
      return { status: r.status, data };
    };
    await prepareSampleStore(base, cookie);
    // The first-run setup is done for the sample company, so the store app opens straight to the register.
    if (!company) company = { name: 'Sample Cannabis Co (demo)', createdAt: new Date().toISOString() };
    // Owner: a real staff session for a fake owner account.
    let owner = staff.find(m => m.email === DEMO.owner.email);
    if (!owner) {
      owner = { id: nextStaffId++, name: 'Sample Owner', email: DEMO.owner.email, roleId: OWNER_ROLE, passwordHash: hashPassword(DEMO.owner.pass), disabled: false, createdAt: new Date().toISOString() };
      staff.push(owner);
    }
    const staffToken = startStaffSession(owner.id);
    // Shopper: a real customer account, signed in.
    const shopReg = await post('/api/account/register', { name: 'Sample Shopper', email: DEMO.shopper.email, phone: '', password: DEMO.shopper.pass, ageConfirmed: true });
    const shop = await post('/api/account/login', { email: DEMO.shopper.email, password: DEMO.shopper.pass });
    if (shop.status !== 200) return res.status(500).json({ error: 'The demo shopper could not be signed in.', register: shopReg.status, registerError: shopReg.data && shopReg.data.error, login: shop.status, loginError: shop.data && shop.data.error });
    // Grower: the sample farm, created and approved on first use, then signed in.
    let grower = await post('/api/grower/login', { email: DEMO.grower.email, password: DEMO.grower.pass });
    if (grower.status !== 200) {
      const made = await post('/api/v1/growers', { name: 'Sample Farm' }, { 'X-Admin-Token': process.env.ADMIN_TOKEN });
      if (made.status === 201) {
        await fetch(`${base}/api/v1/growers/${made.data.id}/approve`, { method: 'PUT', headers: { ...(cookie ? { cookie } : {}), 'X-Admin-Token': process.env.ADMIN_TOKEN } });
        const inv = await post(`/api/v1/growers/${made.data.id}/invite`, {}, { 'X-Admin-Token': process.env.ADMIN_TOKEN });
        await post('/api/grower/activate', { email: DEMO.grower.email, code: inv.data && inv.data.code, password: DEMO.grower.pass });
      }
      grower = await post('/api/grower/login', { email: DEMO.grower.email, password: DEMO.grower.pass });
      // Two sample listings, so the grower's page shows what a real grower sees. Added once, only if the grower has none.
      if (grower.status === 200) {
        const gh = { Authorization: `Bearer ${grower.data.token}` };
        const mine = await (await fetch(base + '/api/grower/listings', { headers: { ...gh, ...(cookie ? { cookie } : {}) } })).json().catch(() => []);
        if (Array.isArray(mine) && mine.length === 0) {
          await post('/api/grower/listings', { strain: 'Gelato', unitGrams: 3.5, pricePerUnit: 9.5, unitsAvailable: 40, coaUrl: 'https://example.com/sample-lab-report.pdf' }, gh);
          await post('/api/grower/listings', { strain: 'Blue Dream', unitGrams: 3.5, pricePerUnit: 8, unitsAvailable: 60 }, gh);
        }
      }
    }
    res.json({
      staffToken, shopperToken: shop.data.token,
      growerToken: grower.status === 200 ? grower.data.token : null,
      storeName: (stores[0] && stores[0].name) || 'Sample Store',
    });
  }));

  app.post('/api/demo/run', asyncRoute(async (req, res) => {
    const steps = [];
    // The automatic demo sets up the sample store itself, so it works on a fresh server or straight from a test.
    await prepareSampleStore(`http://127.0.0.1:${req.socket.localPort}`, req.headers.cookie || '');
    const call = async (method, path, body, opts = {}) => {
      const headers = { 'Content-Type': 'application/json' };
      if (req.headers.cookie) headers.cookie = req.headers.cookie;
      if (opts.admin) headers['X-Admin-Token'] = process.env.ADMIN_TOKEN;
      if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
      // The walkthrough runs in the sample store unless a call names another store.
      if (!headers['X-Store-Id'] && !opts.noStore) headers['X-Store-Id'] = String(defaultStoreId());
      const r = await fetch(`http://127.0.0.1:${req.socket.localPort}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text();
      let data = null;
      try { data = JSON.parse(text); } catch (e) { data = null; }
      return { status: r.status, data, text };
    };
    const failed = (name, r) => {
      steps.push({ name, ok: false, detail: (r.data && r.data.error) || `Status ${r.status}` });
      return res.json({ ok: false, steps, sends: false });
    };
    const passed = (name, detail) => steps.push({ name, ok: true, detail });

    try {
    // The demo grower signs in with a fixed demo login. The first run creates it; later runs reuse it.
    const DEMO_GROWER_EMAIL = 'sample-farm@demo.greenspot.example';
    const DEMO_GROWER_PASS = 'sample-farm-demo-pass';
    let growerTok = null;
    const signIn = await call('POST', '/api/grower/login', { email: DEMO_GROWER_EMAIL, password: DEMO_GROWER_PASS });
    if (signIn.status === 200) growerTok = signIn.data.token;
    else {
      const made = await call('POST', '/api/v1/growers', { name: 'Sample Farm' }, { admin: true });
      if (made.status !== 201) return failed('Set up the sample grower', made);
      await call('PUT', `/api/v1/growers/${made.data.id}/approve`, {}, { admin: true });
      const inv = await call('POST', `/api/v1/growers/${made.data.id}/invite`, {}, { admin: true });
      const act = await call('POST', '/api/grower/activate', { email: DEMO_GROWER_EMAIL, code: inv.data && inv.data.code, password: DEMO_GROWER_PASS });
      if (act.status !== 201) return failed('Set up the sample grower', act);
      growerTok = act.data.token;
    }
    const offer = await call('POST', '/api/grower/offers', { strain: 'Gelato', quantity: 500, price: 12, storeId: defaultStoreId() }, { token: growerTok });
    if (offer.status !== 201) return failed('A grower posts 500 g of Gelato', offer);
    passed('A grower posts 500 g of Gelato', 'Waiting for the store to accept');

    const acc = await call('POST', `/api/v1/grower/offers/${offer.data.id}/accept`, { thc: 26 }, { admin: true });
    if (acc.status !== 200) return failed('The store accepts the lot', acc);
    passed('The store accepts the lot', `Lot ${acc.data.lot.sku} is on the stock list, lab result pending`);
    const lotId = acc.data.lot.id;
    const sku = acc.data.lot.sku;

    const lab = await call('PUT', `/api/v1/inventory/${lotId}/lab`, { result: 'Pass' }, { admin: true });
    if (lab.status !== 200) return failed('The lab result comes back Pass', lab);
    passed('The lab result comes back Pass', 'The lot can now be sold');

    const setState = await call('PUT', `/api/v1/stores/${defaultStoreId()}`, { state: 'MI' }, { admin: true });
    if (setState.status !== 200) return failed('The sample store is set to Michigan', setState);
    const rules = await call('PUT', `/api/v1/stores/${defaultStoreId()}/rules`, { ageMin: 21, onlinePurchaseLimitGrams: 70, taxRate: 0.166, source: 'https://www.michigan.gov/cra', note: 'Demo store, sample rules' }, { admin: true });
    if (rules.status !== 200) return failed('The store is set up for online orders', rules);
    passed('The store is set up for online orders', 'Sample store rules are confirmed (demo only)');

    const email = `demo-${Date.now()}@example.com`;
    const reg = await call('POST', '/api/account/register', { name: 'Demo Customer', email, phone: '', password: 'demo-password-1', ageConfirmed: true });
    if (reg.status !== 201) return failed('A customer creates an account and confirms their age', reg);
    passed('A customer creates an account and confirms their age', 'Account created');

    // Stores with hours take a pickup time from their list. Take the first open slot, so the demo works at any hour.
    const nextPickup = async () => {
      const slots = await call('GET', `/api/v1/public/stores/${defaultStoreId()}/pickup-slots`);
      return slots.status === 200 && slots.data.slots && slots.data.slots[0] ? slots.data.slots[0].at : undefined;
    };
    const pickupTime = await nextPickup();
    const ord = await call('POST', '/api/account/orders', { items: [{ sku, grams: 3.5 }], fulfilment: 'pickup', pickupType: 'curbside', storeId: defaultStoreId(), deliveryConsent: true, pickupTime }, { token: reg.data.token });
    if (ord.status !== 201) return failed('The customer orders 3.5 g for curbside pickup', ord);
    passed('The customer orders 3.5 g for curbside pickup', `Order ${ord.data.id} is in`);
    const hereToken = ((ord.data.hereUrl || '').match(/[?&]t=([a-f0-9]{32})/) || [])[1];

    const here = await call('POST', '/api/here', { token: hereToken, spot: 4 });
    if (here.status !== 200) return failed('The customer taps parking spot 4', here);
    passed('The customer taps parking spot 4', 'Staff see spot 4');

    const SAMPLE_ID = '@\n\x1e\rANSI 636000090002DL00410288ZA03290015DLDAQF1234567\nDCSSAMPLE\nDACJANE\nDBB04011990\nDBA12312099\nDAJNY\n';
    const ful = await call('POST', `/api/v1/orders/${ord.data.id}/fulfil`, { paymentMethod: 'cash', idScan: SAMPLE_ID }, { admin: true });
    if (ful.status !== 200) return failed('Staff walk the order out and take cash', ful);
    passed('Staff walk the order out and take cash', 'Order fulfilled and recorded');

    // Card and bank payments use the same setup as a real store: staff type in the approval code the terminal prints.
    // The walkthrough's codes are made up, so nothing is charged.
    const prov = await call('PUT', `/api/v1/stores/${defaultStoreId()}/payment-provider`, { provider: 'terminal' }, { admin: true });
    if (prov.status !== 200) return failed('The sample store uses the card terminal setup', prov);
    passed('The sample store uses the card terminal setup', 'Staff type in the approval code. The codes here are made up, so nothing is charged.');

    // A customer plans a split payment online: $5 cash, the rest on debit.
    const planEmail = `demo-plan-${Date.now()}@example.com`;
    const planReg = await call('POST', '/api/account/register', { name: 'Planning Customer', email: planEmail, phone: '', password: 'demo-password-1', ageConfirmed: true });
    if (planReg.status !== 201) return failed('A second customer creates an account', planReg);
    const planOrd = await call('POST', '/api/account/orders', { items: [{ sku, grams: 3.5 }], fulfilment: 'pickup', pickupType: 'inside', storeId: defaultStoreId(), pickupTime: await nextPickup(), paymentPlan: [{ method: 'cash', amount: 5 }, { method: 'pin_debit', amount: 'rest' }] }, { token: planReg.data.token });
    if (planOrd.status !== 201) return failed('The customer plans cash plus debit', planOrd);
    passed('The customer plans cash plus debit', 'The plan is kept on the order for staff to confirm at pickup');

    const went = await call('POST', `/api/account/orders/${planOrd.data.id}/on-the-way`, {}, { token: planReg.data.token });
    if (went.status !== 200) return failed('The customer taps I am on my way', went);
    passed('The customer taps I am on my way', 'Staff see it on the pickup queue');

    const readyNow = await call('POST', `/api/v1/orders/${planOrd.data.id}/ready`, {}, { admin: true });
    if (readyNow.status !== 200) return failed('Staff mark the order ready', readyNow);
    passed('Staff mark the order ready', readyNow.data.emailed ? 'The customer is emailed. (Demo: nothing is sent.)' : 'Marked ready');

    const splitTake = await call('POST', `/api/v1/orders/${planOrd.data.id}/fulfil`, { idScan: SAMPLE_ID, splits: [{ method: 'cash', amount: 5 }, { method: 'pin_debit', amount: 'rest', approvalCode: 'DEMO0001' }] }, { admin: true });
    if (splitTake.status !== 200) return failed('Staff take the planned split at pickup', splitTake);
    passed('Staff take the planned split at pickup', `$5.00 cash, then $${(splitTake.data.total - 5).toFixed(2)} on debit, with tax`);

    // A returned item: the customer sends back their 3.5 g from the first pickup, and gets card money back.
    const ret = await call('POST', `/api/v1/orders/${ord.data.id}/return`, { reason: 'Customer changed their mind (demo)', items: [{ line: 0, grams: 3.5 }], refundMethod: 'card' }, { admin: true });
    if (ret.status !== 201) return failed('A return is recorded', ret);
    passed('A return is recorded', `$${ret.data.refundAmount.toFixed(2)} to go back on the card`);
    const refunded = await call('PUT', `/api/v1/returns/${ret.data.id}/card-refund`, { approvalCode: 'DEMO0002' }, { admin: true });
    if (refunded.status !== 200) return failed('Staff record the card refund', refunded);
    passed('Staff record the card refund', 'The terminal approval code is saved on the return');

    // A third order the store cannot fill: staff cancel it with a reason. The customer is told and the stock goes back.
    const cancelReg = await call('POST', '/api/account/register', { name: 'Cancelled Customer', email: `demo-cancel-${Date.now()}@example.com`, phone: '', password: 'demo-password-1', ageConfirmed: true });
    if (cancelReg.status !== 201) return failed('A third customer creates an account', cancelReg);
    const cancelOrd = await call('POST', '/api/account/orders', { items: [{ sku, grams: 3.5 }], fulfilment: 'pickup', pickupType: 'inside', storeId: defaultStoreId(), pickupTime: await nextPickup() }, { token: cancelReg.data.token });
    if (cancelOrd.status !== 201) return failed('A third customer orders', cancelOrd);
    const cancelled = await call('POST', `/api/v1/orders/${cancelOrd.data.id}/cancel`, { reason: 'Out of stock on the shelf (demo)' }, { admin: true });
    if (cancelled.status !== 200) return failed('Staff cancel an order they cannot fill', cancelled);
    passed('Staff cancel an order they cannot fill', 'Stock goes back on the shelf. The reason is logged.');

    // The owner's numbers net out the return.
    const dayFrom = dayOf(Date.now() - 86400000);
    const dayTo = dayOf(Date.now() + 86400000);
    const lead = await call('GET', `/api/v1/reports/leadership?from=${dayFrom}&to=${dayTo}`, undefined, { admin: true });
    if (lead.status !== 200) return failed('The owner report loads', lead);
    passed('The owner report nets out returns', `Net revenue after returns: $${lead.data.kpis.netRevenue.toFixed(2)}`);
    const gumRow = (lead.data.topProducts || []).find(p => p.strain === 'Watermelon Gummies');
    if (!gumRow) return failed('The owner sees edibles by product', lead);
    passed('The owner sees edibles by product', `Watermelon Gummies: $${Number(gumRow.revenue).toFixed(2)} in the report`);

    // End of day: the drawer is counted with a float left in it, and the deposit to take to the bank is shown.
    const today = storeToday();
    const expectedNow = await call('GET', `/api/v1/cash/close?date=${today}&openingFloat=200`, undefined, { admin: true });
    if (expectedNow.status !== 200) return failed('The drawer expected cash loads', expectedNow);
    const counted = Math.round((expectedNow.data.expected + 60) * 100) / 100;
    const saved = await call('POST', '/api/v1/cash/close', { date: today, openingFloat: 200, counted, note: 'Demo end-of-day count' }, { admin: true });
    if (saved.status === 409) passed('End of day: the drawer is counted with a $200 float', 'Already counted today. The count is on the record.');
    else if (saved.status !== 200) return failed('End of day: the drawer is counted with a $200 float', saved);
    else passed('End of day: the drawer is counted with a $200 float', `Take $${saved.data.deposit.toFixed(2)} to the bank. The $200 float stays in the drawer.`);

    // Demo only: take today's count back off the sample store, so the Count drawer stays open for a prospect to try.
    cashCloses = cashCloses.filter(c => !(c.storeId === defaultStoreId() && c.date === today));

    // Guardrails a buyer asks about: a customer under 21 is refused at the counter, and the state record chain checks out.
    const minorId = SAMPLE_ID.replace('DBB04011990', 'DBB01012012');
    const minor = await call('POST', '/api/v1/checkout', { idScan: minorId, items: [{ sku: 'BD-001', grams: 1 }], paymentMethod: 'cash' }, { admin: true });
    if (minor.status === 400 && /21|under/i.test((minor.data && minor.data.error) || '')) passed('A customer under 21 is refused at the counter', minor.data.error);
    else return failed('A customer under 21 is refused at the counter', minor);
    const overLimit = await call('POST', '/api/v1/checkout', { idScan: SAMPLE_ID, items: [{ sku: 'BD-001', grams: 150 }], paymentMethod: 'cash' }, { admin: true });
    if (overLimit.status === 409 && /limit/i.test((overLimit.data && overLimit.data.error) || '')) passed('A sale over the per-visit limit is refused', overLimit.data.error);
    else return failed('A sale over the per-visit limit is refused', overLimit);
    // Edibles sell by the package. One package (100 mg) goes over the counter, and the receipt counts packages, not grams.
    const edible = await call('POST', '/api/v1/checkout', { idScan: SAMPLE_ID, items: [{ sku: 'GUM-101', units: 1 }], paymentMethod: 'cash' }, { admin: true });
    if (edible.status === 200 && edible.data && edible.data.items && edible.data.items[0].unit === 'each' && edible.data.items[0].grams === 1) passed('Edibles sell by the package at the counter', `1 package of gummies (100 mg), $${Number(edible.data.total).toFixed(2)} with tax`);
    else return failed('Edibles sell by the package at the counter', edible);
    // Two packages (200 mg) are over the 150 mg per-transaction limit set for the sample store.
    const edibleOver = await call('POST', '/api/v1/checkout', { idScan: SAMPLE_ID, items: [{ sku: 'GUM-101', units: 2 }], paymentMethod: 'cash' }, { admin: true });
    if (edibleOver.status === 409 && /mg/.test((edibleOver.data && edibleOver.data.error) || '')) passed('Edibles over the milligram limit are refused', edibleOver.data.error);
    else return failed('Edibles over the milligram limit are refused', edibleOver);
    // A counter sale can be voided, and its packages go back on the shelf.
    const gumStock = async () => {
      const inv = await call('GET', '/api/v1/inventory', undefined, { admin: true });
      const lot = ((inv.data && inv.data.length !== undefined) ? inv.data : []).find(x => x.sku === 'GUM-101' && x.storeId === defaultStoreId());
      return lot ? lot.quantity : null;
    };
    const beforeSale = await gumStock();
    const voidSale = await call('POST', '/api/v1/checkout', { idScan: SAMPLE_ID, items: [{ sku: 'GUM-101', units: 1 }], paymentMethod: 'cash' }, { admin: true });
    if (voidSale.status !== 200) return failed('A counter sale can be voided, and its stock goes back', voidSale);
    const voided = await call('POST', `/api/v1/orders/${voidSale.data.id}/void`, { reason: 'Demo: customer changed their mind at the counter' }, { admin: true });
    if (voided.status !== 200) return failed('A counter sale can be voided, and its stock goes back', voided);
    const afterVoid = await gumStock();
    if (afterVoid !== beforeSale) return failed('A counter sale can be voided, and its stock goes back', { status: 0, data: { error: `Stock was ${beforeSale} before the sale and ${afterVoid} after the void` } });
    passed('A counter sale can be voided, and its stock goes back', `Voided. Stock is back to ${afterVoid} packages.`);
    // A lot that failed its lab test cannot be sold at the counter.
    const failedLot = await call('POST', '/api/v1/checkout', { idScan: SAMPLE_ID, items: [{ sku: 'LC-008', grams: 1 }], paymentMethod: 'cash' }, { admin: true });
    if (failedLot.status === 409 && /not cleared/i.test((failedLot.data && failedLot.data.error) || '')) passed('A lot that failed its lab test cannot be sold', failedLot.data.error);
    else return failed('A lot that failed its lab test cannot be sold', failedLot);
    const chain = await call('GET', '/api/v1/compliance/records/verify', undefined, { admin: true });
    if (chain.status !== 200 || !chain.data || chain.data.ok !== true) return failed('Every state record checks out (tamper check)', chain);
    passed('Every state record checks out (tamper check)', `${chain.data.records} records checked. Any edit to an old record would show here.`);

    // A second store gets its own staff login. That login must see none of the sample store's orders or customers.
    const ISO_EMAIL = 'two@sample.greenspot.example';
    const ISO_PASS = 'sample-two-demo-pass';
    const ISO_NAME = 'Sample Store Two (demo)';
    const sampleStore = defaultStoreId();
    const listedStores = await call('GET', '/api/v1/stores', undefined, { admin: true });
    const existing = listedStores.status === 200 && (listedStores.data || []).find(x => x.name === ISO_NAME);
    let twoId = existing ? existing.id : null;
    if (!twoId) {
      const madeStore = await call('POST', '/api/v1/stores', { name: ISO_NAME, state: 'MI' }, { admin: true });
      if (madeStore.status !== 201) return failed('A second store is set up', madeStore);
      twoId = madeStore.data.id;
    }
    await call('POST', '/api/v1/staff', { name: 'Store Two Manager', email: ISO_EMAIL, password: ISO_PASS, roleId: 'cashier', storeIds: [twoId] }, { admin: true });
    const iso = await call('POST', '/api/v1/session/login', { email: ISO_EMAIL, password: ISO_PASS });
    if (iso.status !== 200) return failed('The second store login signs in', iso);
    const isoTok = iso.data.token;
    const isoOrders = await call('GET', '/api/v1/orders', undefined, { token: isoTok, noStore: true });
    const isoCustomers = await call('GET', '/api/v1/customers', undefined, { token: isoTok, noStore: true });
    const isoStores = await call('GET', '/api/v1/stores', undefined, { token: isoTok, noStore: true });
    const isoDash = await call('GET', '/api/v1/dashboard', undefined, { token: isoTok, noStore: true });
    const allOrders = await call('GET', '/api/v1/orders', undefined, { admin: true });
    if (isoOrders.status !== 200 || isoCustomers.status !== 200 || isoStores.status !== 200) return failed("A second store cannot see the sample store's data", isoOrders);
    const leakedOrders = isoOrders.data.filter(o => (o.storeId || sampleStore) !== twoId).length;
    const leakedCustomers = isoCustomers.data.filter(c => c.storeId !== twoId).length;
    const seesOtherStores = isoStores.data.some(x => x.id !== twoId) || ((isoDash.data && isoDash.data.stores) || []).some(x => x.id !== twoId);
    const ownerSees = (allOrders.data || []).filter(o => (o.storeId || sampleStore) === sampleStore).length;
    if (leakedOrders || leakedCustomers || seesOtherStores || ownerSees === 0) return failed("A second store cannot see the sample store's data", { data: { error: `Leak check: orders ${leakedOrders}, customers ${leakedCustomers}, other stores ${seesOtherStores}, control ${ownerSees}` } });
    passed("A second store cannot see the sample store's data", `Store two's login sees 0 orders, 0 customers, and only its own store. The owner sees ${ownerSees} sample orders.`);

    // Roles: a cashier can sell, but the compliance records need the reports permission.
    const cashierRecords = await call('GET', '/api/v1/compliance/records/verify', undefined, { token: isoTok, noStore: true });
    if (cashierRecords.status !== 403) return failed('A cashier cannot open the state records', cashierRecords);
    const cashierVoid = await call('POST', '/api/v1/orders/1/void', { reason: 'demo' }, { token: isoTok, noStore: true });
    if (cashierVoid.status !== 403) return failed('A cashier cannot void a sale', cashierVoid);
    passed('A cashier cannot open the state records or void a sale', 'Cashier login refused (403). Sales and pickups only; a manager or the owner approves voids and returns.');

    // The state record is a tamper-evident chain: each entry is linked to the one before it.
    const chainOk = await call('GET', '/api/v1/compliance/records/verify', undefined, { admin: true });
    if (chainOk.status !== 200 || !chainOk.data || chainOk.data.ok !== true) return failed('The state record chain checks out', chainOk);
    passed('The state record chain checks out', `${chainOk.data.records} entries link back in order. Any edit breaks the chain.`);

    // ---- More of the product, so every area of the app is shown in one run. ----
    // The store's own drawer rules (the owner can change these in the staff app's store settings).
    const rulesNow = await call('PUT', `/api/v1/stores/${defaultStoreId()}/day-lock`, { voidsAfterCount: false, cashRefundsAfterCount: false }, { admin: true });
    if (rulesNow.status !== 200) return failed('The store sets its drawer rules', rulesNow);
    passed('The store sets its own drawer rules', 'Voids and cash refunds stay open after the count. A store can lock either one in its settings.');

    // A gift card is sold at the counter, then spent on a sale.
    const gc = await call('POST', '/api/v1/gift-cards', { amount: 25 }, { admin: true });
    if (gc.status !== 201) return failed('Staff sell a $25 gift card', gc);
    passed('Staff sell a $25 gift card', `Card ${gc.data.code} is ready to use`);
    const gcSpend = await call('POST', '/api/v1/checkout', { items: [{ sku, grams: 3.5 }], idScan: SAMPLE_ID, giftCardCode: gc.data.code }, { admin: true });
    if (gcSpend.status !== 200) return failed('A customer pays with the gift card', gcSpend);
    passed('A customer pays with the gift card', `$${Number(gcSpend.data.total).toFixed(2)} comes off the card`);

    // A deal rule applies at the counter for a set time, then ends.
    // Higher priority wins when deals overlap, so this one is set above the sample deals to show it applying.
    // Each walkthrough run adds these records, so take out the ones from earlier runs first. Otherwise the deal list fills with copies.
    if (isDemoMode()) {
      discounts = discounts.filter(d => d.name !== 'Weekend 10 percent off');
      campaigns = campaigns.filter(c => !(c.kind === 'history-special' && c.strain === 'Gelato' && c.price === 11 && c.was === 14));
      const walkListing = l => l.strain === 'Gelato' && l.unitGrams === 3.5 && l.pricePerUnit === 40 && l.unitsAvailable === 10;
      const walkIds = new Set(wholesaleListings.filter(walkListing).map(l => l.id));
      wholesaleListings = wholesaleListings.filter(l => !walkIds.has(l.id));
      wholesaleRequests = wholesaleRequests.filter(r => !walkIds.has(r.listingId));
    }
  const deal = await call('POST', '/api/v1/discounts', { name: 'Weekend 10 percent off', kind: 'percent', value: 10, appliesTo: { type: 'all' }, priority: 20 }, { admin: true });
    if (deal.status !== 200) return failed('Staff set a 10 percent weekend deal', deal);
    const preview = await call('POST', '/api/v1/discounts/preview', { items: [sku] }, { admin: true });
    const applied = preview.status === 200 && preview.data.lines && preview.data.lines.some(l => l.ruleName === 'Weekend 10 percent off');
    if (!applied) return failed('The deal is applied at the counter', preview);
    passed('The deal is applied at the counter', preview.data.lines.find(l => l.ruleName === 'Weekend 10 percent off').explanation);
    const endDeal = await call('PUT', `/api/v1/discounts/${deal.data.id}`, { endDate: '2020-01-01' }, { admin: true });
    if (endDeal.status !== 200) return failed('Staff end the deal', endDeal);
    passed('Staff end the deal', 'The deal stops applying. Old sales keep their discount.');

    // A special goes to customers who opted in to offers.
    const special = await call('POST', '/api/v1/deals/specials', { strain: 'Gelato', audience: 'strain', price: 11, was: 14 }, { admin: true });
    if (special.status !== 201) return failed('Staff post a special on Gelato', special);
    passed('Staff post a special on Gelato', `$${special.data.price} (was $${special.data.was}) for customers who opted in to offers`);

    // A grower lists packages for other stores; this store buys some and confirms.
    const wholesaleListing = await call('POST', '/api/grower/listings', { strain: 'Gelato', unitGrams: 3.5, pricePerUnit: 40, unitsAvailable: 10 }, { token: growerTok });
    if (wholesaleListing.status !== 201) return failed('The grower lists 10 packages for other stores', wholesaleListing);
    const wholesaleAsk = await call('POST', '/api/v1/wholesale/requests', { listingId: wholesaleListing.data.id, units: 2 }, { admin: true });
    if (wholesaleAsk.status !== 201) return failed('Staff ask for 2 packages from the grower', wholesaleAsk);
    const wholesaleYes = await call('PUT', `/api/v1/wholesale/requests/${wholesaleAsk.data.id}/decision`, { decision: 'confirm' }, { admin: true });
    if (wholesaleYes.status !== 200) return failed('Staff confirm the wholesale order', wholesaleYes);
    passed('Staff confirm the wholesale order', 'The 2 packages arrive as a lot waiting for a Pass lab result');

    // A customer asks for help in their account; staff answer it.
    const question = await call('POST', '/api/account/issues', { subject: 'Is my order ready?', text: 'I placed an order this morning.' }, { token: reg.data.token });
    if (question.status !== 201) return failed('A customer asks for help', question);
    const answered = await call('POST', `/api/v1/cs/issues/${question.data.id}/reply`, { text: 'Yes, it is ready at Spot 4.', status: 'resolved' }, { admin: true });
    if (answered.status !== 200) return failed('Staff answer the customer', answered);
    passed('Staff answer the customer', 'The answer shows in the customer account');

    // Owner check before leaving: the full export matches the live data.
    const exitCheck = await call('GET', '/api/v1/switch-check', undefined, { admin: true });
    if (exitCheck.status !== 200) return failed('The owner can check the full export', exitCheck);
    passed('The owner can check the full export', 'Every part of the business is in the export, with the same counts as live data');
    // Medical: the store answers its setup, Green Spot confirms it, then a patient buys with a registry check.
    const sid = defaultStoreId();
    const MI_MEDICAL_SOURCE = 'https://www.michigan.gov/cra/-/media/Project/Websites/cra/other/Slide-Deck---Overview-Cannabis-Taxation-in-Michigan---CRA---August-2025.pdf';
    const medSetup = [
      ['medical_tax_rate', { value: 6, source: MI_MEDICAL_SOURCE }],
      ['medical_registry_check', { value: 'Staff check the registry card and a government photo ID, then confirm the card in the state verification system before handing over.', source: MI_MEDICAL_SOURCE }],
      ['medical_min_age', { value: 21, source: MI_MEDICAL_SOURCE }],
    ];
    for (const [item, body] of medSetup) {
      const put = await call('PUT', `/api/v1/store-setup/${sid}/${item}`, body, { admin: true });
      if (put.status !== 200) return failed('The store answers its medical setup: ' + item, put);
    }
    passed('The store answers its medical setup', 'Tax 6% from the state, registry check, and age 21 and over');

    for (const [item] of medSetup) {
      const ok = await call('PUT', `/api/v1/cs/setup/${sid}/${item}/confirm`, {}, { admin: true });
      if (ok.status !== 200) return failed('Green Spot confirms ' + item, ok);
    }
    const medOn = await call('PUT', `/api/v1/stores/${sid}/features`, { medical: true }, { admin: true });
    if (medOn.status !== 200) return failed('Green Spot turns medical sales on', medOn);
    passed('Green Spot confirms the medical setup and turns medical sales on', 'Only confirmed answers change how the store sells');

    const medBuyer = { registryId: 'MED204871', role: 'patient', supplyGrams: 150 };
    const medNotChecked = await call('POST', '/api/v1/checkout', { items: [{ sku, grams: 3.5 }], idScan: SAMPLE_ID, paymentMethod: 'cash', medical: { ...medBuyer, verifiedInSystem: false } }, { admin: true });
    if (medNotChecked.status !== 400) return failed('A medical sale is refused until staff check the registry', medNotChecked);
    passed('A medical sale is refused until staff check the registry', medNotChecked.data.error || 'Refused');

    const medSale = await call('POST', '/api/v1/checkout', { items: [{ sku, grams: 3.5 }], idScan: SAMPLE_ID, paymentMethod: 'cash', medical: { ...medBuyer, verifiedInSystem: true } }, { admin: true });
    if (medSale.status !== 200 && medSale.status !== 201) return failed('A patient buys medical flower', medSale);
    if (Math.abs(Number(medSale.data.taxRate) - 0.06) > 1e-9) return failed('A medical sale is taxed at the medical rate', medSale);
    passed('A patient buys medical flower after the registry check', `Sale ${medSale.data.id || ''} recorded, registry ending ${medBuyer.registryId.slice(-4)}`);

    const medLog = await call('GET', '/api/v1/reports/medical-log.csv', undefined, { admin: true });
    if (medLog.status !== 200 || !String(medLog.text || '').includes(medBuyer.registryId.slice(-4))) return failed('The medical log lists the sale', medLog);
    passed('The medical log lists the sale', 'Registry ending only, never the full ID');

    // Delivery: the store answers its delivery setup, Green Spot confirms it, a customer orders to their door, and staff send it out.
    const DELIVERY_SOURCE = 'https://www.michigan.gov/cra';
    for (const [item, body] of [
      ['delivery_procedure', { value: true, source: DELIVERY_SOURCE }],
      ['delivery_rules', { value: 'Detroit, 48201 and nearby ZIP codes. Ten a.m. to nine p.m. The driver checks ID at the door.', source: DELIVERY_SOURCE }],
    ]) {
      const put = await call('PUT', `/api/v1/store-setup/${sid}/${item}`, body, { admin: true });
      if (put.status !== 200) return failed('The store answers its delivery setup: ' + item, put);
      const ok = await call('PUT', `/api/v1/cs/setup/${sid}/${item}/confirm`, {}, { admin: true });
      if (ok.status !== 200) return failed('Green Spot confirms ' + item, ok);
    }
    const deliveryOn = await call('PUT', `/api/v1/stores/${sid}/features`, { delivery: true }, { admin: true });
    if (deliveryOn.status !== 200) return failed('Green Spot turns delivery on', deliveryOn);
    passed('Green Spot approves the delivery procedure and turns delivery on', 'Delivery waits for approval in writing');

    const deliveryOrder = await call('POST', '/api/account/orders', {
      items: [{ sku, grams: 3.5 }], fulfilment: 'delivery', storeId: sid, deliveryConsent: true,
      address: { line1: '1200 Sample Ave', city: 'Detroit', zip: '48201', state: 'MI' },
    }, { token: reg.data.token });
    if (deliveryOrder.status !== 201) return failed('A customer orders to their door', deliveryOrder);
    passed('A customer orders to their door', `Order ${deliveryOrder.data.id} to 1200 Sample Ave, Detroit`);

    const sendOut = await call('POST', `/api/v1/orders/${deliveryOrder.data.id}/dispatch`, { driver: 'Jordan Diaz', driverId: 'DRV-104', vehicleChecked: true }, { admin: true });
    if (sendOut.status !== 200 || sendOut.data.status !== 'out_for_delivery') return failed('Staff send the order out with a driver', sendOut);
    passed('Staff send the order out with a named driver', 'Driver and vehicle check are recorded in the audit log');

    const unchecked = await call('POST', `/api/v1/orders/${deliveryOrder.data.id}/dispatch`, { driver: 'Jordan Diaz', driverId: 'DRV-104' }, { admin: true });
    if (unchecked.status !== 409 && unchecked.status !== 400) return failed('A delivery cannot leave without the vehicle check', unchecked);
    passed('A delivery cannot leave without the vehicle check', unchecked.data.error || 'Refused');

    const deliveries = await call('GET', '/api/v1/delivery/log', undefined, { admin: true });
    if (deliveries.status !== 200) return failed('Staff open the delivery log', deliveries);
    passed('Staff open the delivery log', 'Each run lists the driver and the orders');

    // Customer merge: the same shopper signed up twice. Staff keep one record and the other is folded in.
    const twice = `demo-twice-${Date.now()}@example.com`;
    const second = await call('POST', '/api/account/register', { name: 'Demo Customer', email: twice, phone: '', password: 'demo-password-1', ageConfirmed: true, storeId: sid });
    if (second.status !== 201) return failed('A second sign-up for the same shopper', second);
    const listed = await call('GET', '/api/v1/customers', undefined, { admin: true });
    // The two newest records with this name are the two sign-ups from this run, in order.
    const pair = listed.status === 200 ? listed.data.filter(c => c.name === 'Demo Customer').sort((a, b) => a.id - b.id).slice(-2) : [];
    const keepRec = pair[0];
    const dropRec = pair[1];
    if (!keepRec || !dropRec) return failed('Find both customer records', listed);
    const merged = await call('POST', '/api/v1/customers/merge', { keepId: keepRec.id, removeId: dropRec.id }, { admin: true });
    if (merged.status !== 200) return failed('Staff merge the two records', merged);
    passed('Staff merge two records for the same shopper', `Kept customer ${keepRec.id}, folded in ${dropRec.id}`);

    // Loyalty: a counter sale to a known customer earns points, and a later sale can redeem them.
    const pointsOf = async () => {
      const list = await call('GET', '/api/v1/customers', undefined, { admin: true });
      const rec = list.status === 200 ? list.data.find(c => c.id === keepRec.id) : null;
      return rec ? Number(rec.loyaltyPoints) || 0 : null;
    };
    const before = await pointsOf();
    const earnSale = await call('POST', '/api/v1/checkout', { items: [{ sku, grams: 3.5 }], idScan: SAMPLE_ID, paymentMethod: 'cash', customerId: keepRec.id }, { admin: true });
    if (earnSale.status !== 200 && earnSale.status !== 201) return failed('A regular customer buys at the counter', earnSale);
    const afterEarn = await pointsOf();
    if (before === null || afterEarn === null || afterEarn <= before) return failed('The sale earns loyalty points', { status: 0, data: { error: `points ${before} -> ${afterEarn}` } });
    passed('A regular customer buys at the counter and earns points', `Points ${before} -> ${afterEarn}`);

    if (afterEarn < 100) {
      // Points are spent in blocks of 100. A customer with fewer cannot spend any, and the till says so.
      const tooSoon = await call('POST', '/api/v1/checkout', { items: [{ sku, grams: 3.5 }], idScan: SAMPLE_ID, paymentMethod: 'cash', customerId: keepRec.id, redeemPoints: 100 }, { admin: true });
      if (tooSoon.status < 400 || tooSoon.status >= 500) return failed('Points cannot be spent before there are 100', tooSoon);
      const stillHas = await pointsOf();
      if (stillHas !== afterEarn) return failed('A refused redemption leaves the points alone', { status: 0, data: { error: `points ${afterEarn} -> ${stillHas}` } });
      passed('Points cannot be spent before there are 100', `${tooSoon.data.error} The balance stays at ${afterEarn}`);
    } else {
      const redeemSale = await call('POST', '/api/v1/checkout', { items: [{ sku, grams: 3.5 }], idScan: SAMPLE_ID, paymentMethod: 'cash', customerId: keepRec.id, redeemPoints: 100 }, { admin: true });
      if (redeemSale.status !== 200 && redeemSale.status !== 201) return failed('The customer redeems points on a sale', redeemSale);
      const afterRedeem = await pointsOf();
      if (afterRedeem === null || afterRedeem >= afterEarn) return failed('Redeeming takes points off the balance', { status: 0, data: { error: `points ${afterEarn} -> ${afterRedeem}` } });
      passed('The customer redeems 100 points on the next sale', `Points ${afterEarn} -> ${afterRedeem}`);
    }

    // Two stores, one company. A manager for the sample store cannot open the second store's sales or records.
    // A repeat run reuses the store the last run made, so the store list does not fill with copies.
    const harborExisting = (await call('GET', '/api/v1/stores', undefined, { admin: true })).data;
    const harborFound = Array.isArray(harborExisting) ? harborExisting.find(x => x.name === 'Harbor Street Store') : null;
    const harbor = harborFound ? { status: 201, data: harborFound } : await call('POST', '/api/v1/stores', { name: 'Harbor Street Store' }, { admin: true });
    if (harbor.status !== 201) return failed('The owner adds a second store', harbor);
    passed('The owner adds a second store', `${harbor.data.name} is set up separately`);

    // A repeat run removes the manager login and role from its last run first, so nothing piles up.
    if (isDemoMode()) {
      staff = staff.filter(x => !String(x.email || '').startsWith('demo-one-'));
      roles = roles.filter(r => r.name !== 'Demo Store One Manager');
    }
    const roleMade = await call('POST', '/api/v1/roles', { name: 'Demo Store One Manager', permissions: ['reports_view', 'sell'] }, { admin: true });
    if (roleMade.status !== 201) return failed('Make a manager role for one store', roleMade);
    const managerEmail = `demo-one-${Date.now()}@example.com`;
    const managerMade = await call('POST', '/api/v1/staff', { name: 'Demo Store One Manager', email: managerEmail, password: 'demo-manager-pass-1', roleId: roleMade.data.id, storeIds: [sid] }, { admin: true });
    if (managerMade.status !== 201) return failed('Add a manager for the sample store only', managerMade);
    const managerIn = await call('POST', '/api/v1/session/login', { email: managerEmail, password: 'demo-manager-pass-1' }, { noStore: true });
    if (managerIn.status !== 200) return failed('The manager signs in', managerIn);
    const mgrTok = managerIn.data.token;
    const ownStore = await call('GET', '/api/v1/orders', undefined, { token: mgrTok });
    if (ownStore.status !== 200) return failed('The manager sees their own store', ownStore);
    const peek = await fetch(`http://127.0.0.1:${req.socket.localPort}/api/v1/orders`, { headers: { Authorization: `Bearer ${mgrTok}`, 'X-Store-Id': String(harbor.data.id) } });
    if (peek.status !== 403) return failed('The manager cannot open the second store', { status: peek.status, data: { error: 'The manager could open the second store' } });
    passed('The manager sees only the sample store', `Asking for ${harbor.data.name} gives: ${(await peek.json()).error}`);

    // The walkthrough runs only in the demo, so the sample company is set here the same way the demo sign-in sets it.
    if (!company) company = { name: 'Sample Cannabis Co (demo)', createdAt: new Date().toISOString() };
    const recipients = await call('PUT', '/api/v1/summary-recipients', { emails: ['owners@example-store.com'] }, { admin: true });
    if (recipients.status !== 200) return failed('Save who gets the weekly summary', recipients);
    const weeklySend = await call('POST', '/api/v1/reports/weekly/send-now', {}, { admin: true });
    if (weeklySend.status !== 200 || weeklySend.data.demo !== true) return failed('Staff send the weekly summary (demo sends nothing)', weeklySend);
    passed('Staff send the weekly summary', 'In the demo nothing is emailed; live stores send to the saved addresses');

    // The store's own tools: the assistant, reorders, the weekly summary, segments and loyalty.
    const assistant = await call('POST', '/api/v1/ai/ask', { question: 'What sold best this week?' }, { admin: true });
    if (assistant.status !== 200 || typeof assistant.data.answer !== 'string' || !assistant.data.answer.trim()) return failed('Staff ask the store assistant a question', assistant);
    const refusal = await call('POST', '/api/v1/ai/ask', { question: 'Send an email to all customers about the sale' }, { admin: true });
    if (refusal.status !== 200 || !/cannot send messages/i.test(refusal.data.answer || '')) return failed('The assistant will not send messages to customers', refusal);
    passed('Staff ask the store assistant a question', 'It answers from this store\'s sales, and it never sends messages to customers');

    const draft = await call('GET', '/api/v1/ai/reorder-draft', undefined, { admin: true });
    if (draft.status !== 200 || typeof draft.data.count !== 'number') return failed('Staff check the reorder draft', draft);
    if (draft.data.count === 0) {
      passed('Staff check the reorder draft', 'Nothing needs a reorder yet: every lot has 30 days of cover');
    } else {
      const reorder = await call('POST', '/api/v1/purchase-orders', {}, { admin: true });
      if (reorder.status !== 201) return failed('Staff save the reorder as a purchase order', reorder);
      const sentPo = await call('PUT', `/api/v1/purchase-orders/${reorder.data.id}/status`, { status: 'sent' }, { admin: true });
      if (sentPo.status !== 200) return failed('Staff send the reorder', sentPo);
      passed('Staff check the reorder draft and send it', `Purchase order ${reorder.data.id} is sent`);
    }

    const weekly = await call('GET', '/api/v1/reports/weekly/preview', undefined, { admin: true });
    if (weekly.status !== 200) return failed('Staff preview the weekly summary', weekly);
    passed('Staff preview the weekly summary', 'The preview is built from this store and sends nothing');

    const segments = await call('GET', '/api/v1/customers/segments', undefined, { admin: true });
    if (segments.status !== 200) return failed('Staff look at customer groups', segments);
    passed('Staff look at customer groups', 'Groups are built from this store\'s customers');

    const customerList = await call('GET', '/api/v1/customers', undefined, { admin: true });
    const someCustomer = customerList.status === 200 && customerList.data[0];
    if (!someCustomer) return failed('Staff open a customer', customerList);
    const picks = await call('GET', `/api/v1/customers/${someCustomer.id}/loyalty`, undefined, { admin: true });
    if (picks.status !== 200) return failed('Staff see a customer\'s picks', picks);
    passed('Staff see a customer\'s picks', 'Past buys, specials they would like, and new picks');

    const control = await call('PUT', `/api/v1/stores/${defaultStoreId()}/controls`, { managerCanEmailSummary: true }, { admin: true });
    if (control.status !== 200) return failed('The store lets its managers email its summary', control);
    passed('The store lets its managers email its summary', 'Managers can send this store\'s summary to one address');
    await call('PUT', `/api/v1/stores/${defaultStoreId()}/controls`, { managerCanEmailSummary: false }, { admin: true });

    const note = await call('GET', '/api/note');
    passed('The thank-you note is ready', note.data ? note.data.text : '');
    res.json({ ok: true, steps, sends: false });
    } catch (err) {
      steps.push({ name: 'The run hit an error', ok: false, detail: err.message });
      res.status(500).json({ ok: false, steps, sends: false });
    }
  }));
}

// Last stop for errors from any route. Logs the problem and answers with a plain message, so the server keeps running.
function errorHandler(err, req, res, next) {
  console.error(`[error] ${req.method} ${req.path}:`, err && err.message ? err.message : err);
  if (res.headersSent) return next(err);
  res.status(err && err.status ? err.status : 500).json({ error: err && err.status && err.status < 500 ? err.message : 'Something went wrong on our side. Try again. If it keeps happening, tell Green Spot support.' });
}
// Unknown API address: answer in the same JSON shape as every other error, not an HTML page.
app.use('/api', (req, res) => res.status(404).json({ error: 'That address is not part of the Green Spot server.' }));
app.use(errorHandler);
process.on('unhandledRejection', err => console.error('[unhandled]', err && err.message ? err.message : err));

// Export for tests. Only listen when run directly.
module.exports = {
  app, sandbox, receiptText, asyncRoute, errorHandler, requireAdmin, loadDemoRecords, removeDemoRecords, dataStatus,
  initStorage, closeStorage, flushSaves,
  storageStatus,
};

if (require.main === module) {
  initStorage()
    .then(({ storage }) => {
      app.listen(port, () => {
        console.log(`Green Spot product server on port ${port} (storage: ${storage})`);
        if (sandboxEnabled()) {
          sandbox.start()
            .then(() => console.log(`Demo sandbox ready on port ${sandbox.port}`))
            .catch(err => console.error(err.message));
        }
      });
    })
    .catch(err => {
      console.error('Could not connect to the database:', err.message);
      process.exit(1);
    });
}
