// Demo site switch. Set DEMO_MODE=on on a demo service and it:
// never connects to a database, loads sample data only, sends no email and no state reports,
// shows a demo banner on every page, and asks for the demo password for everything.
function isDemoMode() {
  return process.env.DEMO_MODE === 'on';
}

const DEMO_BANNER = '<div id="demoBanner" style="position:sticky;top:0;z-index:9999;background:#14352a;color:#e8f3ec;display:flex;align-items:center;justify-content:center;gap:.6rem;padding:.45rem 1rem;font:500 13px/1.4 system-ui,sans-serif;"><span style="background:#e0a526;color:#1f1400;font-weight:700;border-radius:999px;padding:.1rem .55rem;font-size:11px;letter-spacing:.06em;">DEMO</span><span>Sample data only. Nothing is saved, sent, or reported to the state.</span></div>';

module.exports = { isDemoMode, DEMO_BANNER };
