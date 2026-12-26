# Green Spot go-live checklist

This is the one living list for getting to customers. Update it as items change. Nothing here is a reminder to do work now: items under "Once we have customers" wait until a real store is signed up.

## Done (built and tested)
- Pre-launch check: `npm run smoke` loads every page, checks scripts parse, and checks the key routes (56 checks).
- Live-site check: `LIVE_URL=https://your-site.onrender.com npm run live-check`. It makes read-only requests and never signs in. It confirms the data is in Postgres, the demo pages and demo sessions are closed, sample records are locked without a sign-in, first-run setup is done, and the uptime endpoint answers. Run it right after each deploy. Any FAIL line says what to fix.
- State rules for all 23 adult-use states and 16 medical-only states, each with a source and date (`lib/jurisdictions.js`).
- Wisconsin, Virginia (until July 1, 2027), and DC are locked.
- Medical-only stores can be set up by customers and flagged for CS review. Sales stay closed until CS confirms rules and license.
- Nebraska medical limit is held until the Governor signs. Flip `signedOff` in `lib/jurisdictions.js` to turn it on.
- Compliance records are tamper-evident. Inspector pack download (`/api/v1/compliance/inspector-pack`).
- CS page: store list, "Needs review" box, "Rules to check" box, email of rules to check.
- Staff app shows a demo-data banner when sample data is on.
- Owner phone page (`/owner.html`) with a 7-day summary and inspector pack download.
- Tracking vendor access setup item.
- Open items tab on the CS page: platform checks (Metrc sandbox, Michigan medical accounts, New York tracking) closed by CS with a note and source; each store's unanswered and unconfirmed setup questions listed for the customer admin and CS.
- Support promise: every store question gets a reply within 24 hours. The CS page shows the average first reply and anything waiting past the promise (`/api/v1/support-promise`).
- Cross-store check: the leadership report's store rows add up to the company totals (tested with two stores).
- Tests: 346 passing (`npm test`).
- Michigan delivery: driver name and employee ID are required at dispatch. Approval must be confirmed before delivery turns on, customer consent is saved on each delivery order, and dispatch blocks a Michigan delivery over $3,000 (see `docs/laws-and-facts.md`).
- Metrc stand-in (`scripts/metrc-stand-in.js`): a local stand-in that checks our request format. It is not Metrc; the state sandbox confirms the real format.
- Delivery is real: the driver board shows orders out now, and the daily delivery log shows driver, times, and ID checks (`GET /api/v1/delivery`, `GET /api/v1/delivery/log`). Dispatch needs a driver name, and the fake delivery stub is removed.
- Public status page (`GET /api/v1/status`): uptime, requests, and server errors since the server last started.
- End-of-day cash count: staff count the drawer, the system compares it with that day's cash sales, and a difference over $2 needs a note. Saved in the compliance record. Staff use it on the "Count drawer" screen in the staff app.

## Once we have customers (click these when a real store signs up)
1. **Metrc or BioTrack connection.** Get the vendor sandbox and a license key from the store. Then tell me to start the connection. Michigan is the first state.
2. **Turn off demo mode and demo data.** (Then run the live-site check above; it fails until this is done.) On Render, set `DEMO_MODE` to off (or remove it), set `DEMO_DATA=off`, and redeploy. Then check `/demo.html` returns a redirect to the demo login and `/api/demo/sessions` returns 404. If either one opens a sample page, demo mode is still on.
3. **Email.** On Render, set `RESEND_API_KEY`, `EMAIL_FROM`, and `SUPPORT_EMAIL`. Confirm a test email arrives.
4. **Set the site address.** Set `PUBLIC_ORIGIN` to the real https address of the site (no trailing slash). Reset and here links in emails use it.
5. **Real database test.** Set `TEST_DATABASE_URL` in your environment (never in chat), then run `npm run test:db`.
6. **Store setup walkthrough.** The owner fills in the setup checklist. CS confirms rules, the license, and the tracking vendor.
7. **Terms and privacy.** Draft pages exist only after a lawyer reviews them.
8. **Backup restore test.** Restore a backup to a test database and confirm the data matches.

## Built in this round (ready for the first customer)
- State tracking sender: sales go to the Michigan receipts endpoint once a store connects its tracking account. Keys are encrypted and never shown again. A sale with a product that has no state package tag is reported, not sent.
- Store tracking connect and send endpoints. Tracking status shows on the compliance queue.
- CS page shows a notice when email is off.
- Legal drafts (not for publication) in docs/legal-drafts.md.
- Positioning notes in docs/positioning.md.
- Switch page (`/switch.html`): import products, import sales history, run the side-by-side check, and estimate ROI from the owner's own numbers.
- Sales history import (read-only, never sent to the state). Side-by-side check: unknown products, over-limit sales, tax mismatches against the confirmed rate.
- Browser check: all four screens load with no script errors. Every button on the switch page and every CS tab was clicked through with no script errors (Dec 24).

## Closed in this round
- Product state package tags: product import reads a Metrc tag column and refuses bad tags.
- Backup restore check: a backup downloads and passes the completeness check (test).
- Switch page: every button clicked through (sample import, daily check, report, time, sandbox, estimate). A missing sales history now answers 409 with a plain message, not a 404.

## Still open (outside the build)
- Metrc Michigan sandbox: confirm field names and login with a real sandbox account. Owner: store and vendor.
- Sample POS exports: a real export from the store's old system, so import column names can be matched. Owner: store.
- Real database test: `TEST_DATABASE_URL`, set in your environment, never in chat. Owner: you.
- Email on Render: RESEND_API_KEY, EMAIL_FROM, SUPPORT_EMAIL. Owner: you.
- Terms and privacy: lawyer review. Owner: you.
- Owner rule-change email: who receives it. Owner: you.
- Nebraska: waiting on the Governor.
- Uptime history: point an outside monitor (for example a free uptime service) at `/api/v1/status` every 5 minutes. Owner: you. The status page itself only counts since the last restart.
- Michigan delivery rules: our Michigan entry has no delivery rule yet. The CRA (or a Michigan cannabis attorney) must confirm before any Michigan store turns delivery on. Owner: you.
