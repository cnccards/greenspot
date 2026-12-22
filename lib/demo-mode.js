// Demo site switch. Set DEMO_MODE=on on a demo service and it:
// never connects to a database, loads sample data only, sends no email and no state reports,
// shows a demo banner on every page, and asks for the demo password for everything.
function isDemoMode() {
  return process.env.DEMO_MODE === 'on';
}

const DEMO_BANNER = '<div id="demoBanner" style="position:sticky;top:0;z-index:9999;background:#b45309;color:#fff;text-align:center;padding:.4rem .6rem;font:600 14px system-ui,sans-serif;">DEMO. Sample data only. Nothing is saved, sent, or reported to the state.</div>';

module.exports = { isDemoMode, DEMO_BANNER };
