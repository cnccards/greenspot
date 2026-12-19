// Connection settings for traceability, payments, hardware and delivery.
// Stored in memory for now (Postgres persistence is the next step).
// Secrets are encrypted before storage and only masked values are ever returned.
const { encryptSecret, maskSecret } = require('./secrets');

// Allowed values per section. Anything outside these is rejected.
const SECTIONS = {
  traceability: {
    secretField: 'apiKey',
    fields: {
      system: ['metrc', 'biotrack', 'both', 'none'],
    },
  },
  payments: {
    secretField: 'apiKey',
    fields: {
      provider: ['aeropay', 'plaid', 'hypur', 'none'],
    },
  },
  delivery: {
    secretField: 'apiKey',
    fields: {
      provider: ['onfleet', 'native', 'none'],
    },
  },
  hardware: {
    secretField: null,
    fields: {
      scanner: ['usb_bluetooth', 'none'],
      printer: ['star_epson_network', 'none'],
      display: ['tablet', 'none'],
    },
  },
};

// Status values shown in the UI. Nothing becomes "connected" until a real adapter verifies it.
const STATUS = {
  notConfigured: 'not_configured',
  savedUnverified: 'saved_unverified',
  missingKey: 'missing_key',
  adapterNotImplemented: 'adapter_not_implemented',
  hardwareSaved: 'preferences_saved',
};

const store = {}; // storeId -> { section -> record }

function getRecord(storeId, section) {
  return (store[storeId] && store[storeId][section]) || null;
}

function publicView(section, record) {
  const def = SECTIONS[section];
  const out = { section, status: STATUS.notConfigured, fields: {}, keyMasked: null, updatedAt: null };
  if (!record) return out;
  out.status = record.status;
  out.fields = { ...record.fields };
  out.keyMasked = record.keyMasked || null;
  out.updatedAt = record.updatedAt;
  if (!def.secretField) out.keyMasked = null;
  return out;
}

function listSettings(storeId = 'default') {
  return Object.keys(SECTIONS).map(section => publicView(section, getRecord(storeId, section)));
}

// Validates and saves one section. Returns { ok, error?, status, body? }.
// `body` may contain field values and, for sections with a secret, `apiKey`:
//   - apiKey omitted  -> keep the existing key
//   - apiKey === ''   -> clear the key
//   - apiKey present  -> encrypt and replace
function saveSection(storeId, section, body, env = process.env) {
  const def = SECTIONS[section];
  if (!def) return { ok: false, status: 404, error: 'Unknown section' };

  const existing = getRecord(storeId, section);
  const fields = { ...(existing ? existing.fields : {}) };

  for (const [name, allowed] of Object.entries(def.fields)) {
    if (body[name] === undefined) {
      if (!fields[name]) fields[name] = allowed[allowed.length - 1]; // default: last option ("none")
      continue;
    }
    if (!allowed.includes(body[name])) {
      return { ok: false, status: 400, error: `Invalid ${name}. Allowed: ${allowed.join(', ')}` };
    }
    fields[name] = body[name];
  }

  let encryptedKey = existing ? existing.encryptedKey : null;
  let keyMasked = existing ? existing.keyMasked : null;

  if (def.secretField && body[def.secretField] !== undefined) {
    const raw = String(body[def.secretField]);
    if (raw === '') {
      encryptedKey = null;
      keyMasked = null;
    } else {
      try {
        encryptedKey = encryptSecret(raw, env);
      } catch (err) {
        return { ok: false, status: 503, error: 'Cannot store API keys: SETTINGS_ENCRYPTION_KEY is not configured' };
      }
      keyMasked = maskSecret(raw);
    }
  }

  let status;
  if (!def.secretField) status = STATUS.hardwareSaved;
  else if (encryptedKey) status = STATUS.savedUnverified;
  else status = STATUS.missingKey;

  if (!store[storeId]) store[storeId] = {};
  store[storeId][section] = {
    fields,
    encryptedKey,
    keyMasked,
    status,
    updatedAt: new Date().toISOString(),
  };
  return { ok: true, status: 200, body: publicView(section, store[storeId][section]) };
}

// Runs a connection test. This never contacts a vendor yet: no adapter is implemented,
// so the honest result is "adapter_not_implemented", never "connected".
function testSection(storeId, section) {
  const def = SECTIONS[section];
  if (!def) return { ok: false, status: 404, error: 'Unknown section' };
  const record = getRecord(storeId, section);
  if (!def.secretField) {
    return { ok: true, status: 200, body: { section, status: STATUS.hardwareSaved, message: 'Hardware preferences are saved. Device drivers are not implemented yet.' } };
  }
  if (!record || !record.encryptedKey) {
    return { ok: true, status: 200, body: { section, status: STATUS.missingKey, message: 'Add an API key before testing.' } };
  }
  return {
    ok: true,
    status: 200,
    body: {
      section,
      status: STATUS.adapterNotImplemented,
      message: 'Key is stored. No live connection was made because the vendor adapter for this system is not built yet.',
    },
  };
}

module.exports = { SECTIONS, STATUS, listSettings, saveSection, testSection };
