# Setting up a dispensary (one deployment each)

Each dispensary gets its own server and its own Postgres database. Their data never shares a database
with another dispensary. Their company can hold several stores; reports cover all of them or one at a time.

Hosting screens change over time. The steps below name what to set, not where to click. Check the
current hosting dashboard before you start.

## 1. Create the database
- Create a Postgres database for this dispensary only.
- Copy its internal connection URL (keep it private, never paste it in chat or email).

## 2. Create the web service
- Create a web service from the `cnccards/greenspot` repository, branch `main`.
- Build command: `npm install`. Start command: `npm start`.

## 3. Set the environment variables
| Name | Value | Notes |
| --- | --- | --- |
| `DATABASE_URL` | the URL from step 1 | Required. Without it, data is lost on restart. |
| `ADMIN_TOKEN` | a long random string | This is the **setup code** the dispensary types during setup. Give it to them once. |
| `SETTINGS_ENCRYPTION_KEY` | 32 random bytes, base64 | Generate with: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `DEMO_DATA` | `off` | Keeps sample lots and sales out of a live store. |
| `SUPPORT_ACCESS` | `off` after setup, or leave unset | See the decision below. |
| `RESEND_API_KEY` | from the Resend dashboard | Sends password reset emails. Keep it private. Without it, no emails are sent. |
| `EMAIL_FROM` | e.g. `Green Spot <help@yourdomain.com>` | Must be on a domain verified in Resend. |
| `NODE_ENV` | `production` | Stops reset links from being written to the server log. |

## 4. Check it is running
- Open `/api/v1/health`. It should say `"storage": "postgres"`.
- If it says `"memory"`, `DATABASE_URL` is missing. Fix that before going further.

## 5. Hand over to the dispensary
- Send them the site address and the setup code, in person or by phone.
- They open `/setup.html`, enter the setup code, name the company and first store, pick its state,
  and create the owner login. Setup runs once and then locks.
- Then they add their other stores and staff logins under Settings. Each store's state sets its
  tax, age and online rules. Those rules are placeholders until a professional verifies them.

## 6. Before they take real sales
- Each store's rules show "placeholder, not verified" until verified for that state.
- Confirm the traceability system for each state (Metrc or BioTrack) and get sandbox access.
- Confirm the payment provider and processor account.
- Run one test sale at each store and one test online order.

## Decision: support access after setup
`ADMIN_TOKEN` also gives Green Spot support full owner access, as a support override.
- Leave it on: support can help if the owner is locked out. The dispensary has to trust Green Spot with their data.
- Set `SUPPORT_ACCESS=off` after setup: nobody outside the dispensary can get in. If the owner loses
  every login, recovery needs a database-level reset. Decide this with the dispensary before you hand over.

## Free to start (checked December 2026)
- **Email:** Resend's free plan allows 3,000 emails a month and 100 a day, with no card needed. Free plans
  allow one verified domain. Paid plans start at $20 a month for 50,000 emails.
- **Hosting:** Render's free web service spins down after 15 minutes without traffic, and the first request
  after that takes about a minute. Free web services also cannot send mail on the standard mail ports, which
  is why email goes through Resend's HTTPS service.
- **Database:** Render's free Postgres expires 30 days after it is created. After that it is unavailable until
  you upgrade, and Render deletes it 14 days later. Only one free database per account.
  **Plan for this:** before day 30, either upgrade the database or move the data. Do not treat the free
  database as permanent storage.

## Known gaps
- Customers and staff who forget a password get a reset email, but only after `RESEND_API_KEY` and `EMAIL_FROM` are set.
- Reset requests are not rate-limited yet, so someone could flood an inbox with reset emails.
- Sign-in lockout is in memory, so a restart clears it.
- The database saves the whole state after every change. Fine for one dispensary, but review it before a very large store.
