// Sends email through Resend (https://resend.com). Free plan: 3,000 emails a month, 100 a day.
// Needs two settings on the server:
//   RESEND_API_KEY  the key from the Resend dashboard (keep it private)
//   EMAIL_FROM      an address on a domain you have verified in Resend, e.g. "Green Spot <help@yourdomain.com>"
// Until both are set, emails are not sent. The app says so, and it never writes reset links to the log in production.

let transport = null; // tests replace this to capture emails
const { isDemoMode } = require('./demo-mode');

async function sendEmail({ to, subject, text }) {
  if (isDemoMode()) { console.log(`[demo: email not sent] subject="${subject}"`); return { sent: false, demo: true }; }
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (transport) return transport({ to, subject, text });
  if (!key || !from) {
    console.log(`[email not sent: set RESEND_API_KEY and EMAIL_FROM] subject="${subject}"`);
    return { sent: false, reason: 'not_configured' };
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text }),
    });
    if (!res.ok) {
      console.error(`Email to provider failed with status ${res.status}`);
      return { sent: false, reason: 'provider_error' };
    }
    return { sent: true };
  } catch (err) {
    console.error('Email could not be sent:', err.message);
    return { sent: false, reason: 'network_error' };
  }
}

function setTransport(fn) { transport = fn; }

module.exports = { sendEmail, setTransport };
