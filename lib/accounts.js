// Customer account helpers: password hashing, session tokens, and basic input checks.
// Passwords are stored as salted scrypt hashes. Session tokens are stored only as SHA-256 hashes,
// so a copy of the saved data cannot be used to sign in.
const crypto = require('crypto');

const SESSION_DAYS = 30;

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'base64');
  const want = Buffer.from(parts[2], 'base64');
  const got = crypto.scryptSync(String(password), salt, want.length);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function tokenHash(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function validEmail(email) {
  return typeof email === 'string' && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function sessionExpiry() {
  return new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

module.exports = { hashPassword, verifyPassword, newToken, tokenHash, validEmail, sessionExpiry, SESSION_DAYS };
