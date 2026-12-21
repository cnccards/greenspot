# Green Spot go-live checklist

This is the one living list for getting to customers. Update it as items change. Nothing here is a reminder to do work now: items under "Once we have customers" wait until a real store is signed up.

## Done (built and tested)
- State rules for all 23 adult-use states and 16 medical-only states, each with a source and date (`lib/jurisdictions.js`).
- Wisconsin, Virginia (until July 1, 2027), and DC are locked.
- Medical-only stores can be set up by customers and flagged for CS review. Sales stay closed until CS confirms rules and license.
- Nebraska medical limit is held until the Governor signs. Flip `signedOff` in `lib/jurisdictions.js` to turn it on.
- Compliance records are tamper-evident. Inspector pack download (`/api/v1/compliance/inspector-pack`).
- CS page: store list, "Needs review" box, "Rules to check" box, email of rules to check.
- Staff app shows a demo-data banner when sample data is on.
- Owner phone page (`/owner.html`) with a 7-day summary and inspector pack download.
- Tracking vendor access setup item.
- Tests: 129 passing (`npm test`).

## Once we have customers (click these when a real store signs up)
1. **Metrc or BioTrack connection.** Get the vendor sandbox and a license key from the store. Then tell me to start the connection. Michigan is the first state.
2. **Turn off demo data.** On Render, set `DEMO_DATA=off` and redeploy.
3. **Email.** On Render, set `RESEND_API_KEY`, `EMAIL_FROM`, and `SUPPORT_EMAIL`. Confirm a test email arrives.
4. **Real database test.** Set `TEST_DATABASE_URL` in your environment (never in chat), then run `npm run test:db`.
5. **Store setup walkthrough.** The owner fills in the setup checklist. CS confirms rules, the license, and the tracking vendor.
6. **Terms and privacy.** Draft pages exist only after a lawyer reviews them.
7. **Backup restore test.** Restore a backup to a test database and confirm the data matches.
8. **Pricing.** Set the paid plan once the first customer is live.

## Built in this round (ready for the first customer)
- State tracking sender: sales go to the Michigan receipts endpoint once a store connects its tracking account. Keys are encrypted and never shown again. A sale with a product that has no state package tag is reported, not sent.
- Store tracking connect and send endpoints. Tracking status shows on the compliance queue.
- CS page shows a notice when email is off.
- Legal drafts (not for publication) in docs/legal-drafts.md.
- Positioning notes in docs/positioning.md.
- Switch page (`/switch.html`): import products, import sales history, run the side-by-side check, and estimate ROI from the owner's own numbers.
- Sales history import (read-only, never sent to the state). Side-by-side check: unknown products, over-limit sales, tax mismatches against the confirmed rate.
- Browser check: all four screens load with no script errors. Clicking through each one is still to do.

## Build next (I do these, no clicks needed)
- Product state package tags: add a field on inventory import so each product can carry its tag.
- Metrc sandbox check: confirm field names and the auth scheme once a sandbox account exists.
- Restore test script for backups.
- Owner email when a rule they depend on changes.
