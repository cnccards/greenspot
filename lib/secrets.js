// Encrypts integration API keys at rest (AES-256-GCM).
// Requires SETTINGS_ENCRYPTION_KEY: 32 random bytes, base64-encoded.
// Generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
const crypto = require('crypto');

function loadKey(env = process.env) {
  const raw = env.SETTINGS_ENCRYPTION_KEY;
  if (!raw) return null;
  const key = Buffer.from(raw, 'base64');
  return key.length === 32 ? key : null;
}

function encryptSecret(plaintext, env = process.env) {
  const key = loadKey(env);
  if (!key) throw new Error('SETTINGS_ENCRYPTION_KEY is missing or not 32 bytes (base64)');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, ciphertext].map(b => b.toString('base64')).join('.');
}

function decryptSecret(token, env = process.env) {
  const key = loadKey(env);
  if (!key) throw new Error('SETTINGS_ENCRYPTION_KEY is missing or not 32 bytes (base64)');
  const [ivB64, tagB64, dataB64] = String(token).split('.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
}

// Only ever show the last four characters of a key.
function maskSecret(plaintext) {
  if (!plaintext) return null;
  const s = String(plaintext);
  return s.length <= 4 ? '****' : '****' + s.slice(-4);
}

module.exports = { encryptSecret, decryptSecret, maskSecret, loadKey };
