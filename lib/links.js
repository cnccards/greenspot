// The address used in links sent by email (reset links, here links). A request's Host header can be set by
// whoever sends the request, so when PUBLIC_ORIGIN is set (the real site address) it always wins.
function publicOrigin(req, env = process.env) {
  const configured = String(env.PUBLIC_ORIGIN || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  return `${req.protocol}://${req.get('host')}`;
}

module.exports = { publicOrigin };
