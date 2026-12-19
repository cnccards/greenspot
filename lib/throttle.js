// Slows down password guessing. After MAX_FAILURES wrong passwords for the same key
// (an email plus an IP address) within WINDOW_MS, that key is locked for LOCK_MS.
// Kept in memory: a restart clears it, which is an acceptable trade-off for a small team.
const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;

function createThrottle({ maxFailures = MAX_FAILURES, windowMs = WINDOW_MS, lockMs = LOCK_MS, now = () => Date.now() } = {}) {
  const entries = new Map();
  return {
    // Returns milliseconds left on a lock, or 0 when the key may try again.
    lockedFor(key) {
      const e = entries.get(key);
      if (!e || !e.lockedUntil) return 0;
      const left = e.lockedUntil - now();
      if (left <= 0) { entries.delete(key); return 0; }
      return left;
    },
    recordFailure(key) {
      const t = now();
      let e = entries.get(key);
      if (!e || t - e.firstAt > windowMs) e = { count: 0, firstAt: t, lockedUntil: 0 };
      e.count += 1;
      if (e.count >= maxFailures) e.lockedUntil = t + lockMs;
      entries.set(key, e);
    },
    clear(key) { entries.delete(key); },
  };
}

module.exports = { createThrottle };
