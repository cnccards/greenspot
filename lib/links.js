// The address used in links sent by email (reset links, here links). A request's Host header can be set by
// whoever sends the request, so a link built from it could send a person to a look-alike site.
// When PUBLIC_ORIGIN (the real site address) is set, it always wins. Without it, only a local address is trusted.
// Returns null when no safe address is known; callers must not send a link then.
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]', '::1'];
function publicOrigin(req, env = process.env) {
  const configured = String(env.PUBLIC_ORIGIN || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  if (LOCAL_HOSTS.includes(String(req.hostname || '').toLowerCase())) return `${req.protocol}://${req.get('host')}`;
  return null;
}

module.exports = { publicOrigin };
