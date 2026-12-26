// Drops sessions whose time is up, so a long-running server does not keep every login it has ever seen.
// A session that has expired is refused anyway; removing it changes nothing a person can do.
function pruneExpired(list, now = Date.now()) {
  return list.filter(s => s && new Date(s.expiresAt).getTime() > now);
}

module.exports = { pruneExpired };
