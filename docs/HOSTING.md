# Setting up a dispensary (one deployment each)

Each dispensary gets its own server and its own Postgres database. Their data never shares a database
with another dispensary. Their company can hold several stores; reports cover all of them or one at a time.

Hosting screens change over time. The steps below name what to set, not where to click. Check the
current hosting dashboard before you start.

## 1. Create the database
Free to start: use **Neon** (its free plan does not expire). Steps:
1. Sign up at neon.com and create a project. Name it after the dispensary.
2. On the project's dashboard, click **Connect** and copy the connection string. It starts with `postgres://`
   and includes `sslmode=require`. Keep the full string private; never paste it in chat or email.
3. Set that string as `DATABASE_URL` in the web service's environment (Render: Environment tab), then restart the service.
4. On first start the app creates its table by itself. Check step 4 below to confirm it saved.
5. When the dispensary starts paying, move up to a paid plan with backups. Neon's paid plans keep the same
   string, so nothing else changes. You can also use Render's paid Postgres.

Each dispensary gets its own database. Never share one between dispensaries.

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
| `NODE_ENV` | `production` | Set it on the live site. Reset links are written to the server log only when this is `development`. |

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

## Support access (how Green Spot support gets in)
There are two ways, and the owner controls the first one.

**Owner-granted codes (the default).** In Settings, under Support access, the owner picks 1 hour to 3 days
and gets a one-time code. They give the code to Green Spot support. The code works once, and the access
ends at the time the owner chose. The owner can turn it off at any moment with "Turn off now". Every
request support makes is listed under "Recent support activity", so the owner can see what happened.

**Operator key (`ADMIN_TOKEN`).** Green Spot keeps this for setup, and it also works as a support override.
It is a master key, and every use is recorded in the same activity list. Turn it off for a dispensary with
`SUPPORT_ACCESS=off` once setup is done. That also blocks owner-granted codes, so use it only when you
want no outside access at all.

Recommended: keep `SUPPORT_ACCESS` unset, set the operator key off (`SUPPORT_ACCESS=off`) after setup,
and use owner-granted codes when support is needed. If the owner loses every login and no code can be
issued, recovery needs someone with access to the database. Agree that with the dispensary before handover.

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

## Backups
- Owners can download a full copy from the API at `/api/v1/backup` (signed in as an owner). The file includes
  password hashes, so store it privately.
- To save a copy from the server: `DATABASE_URL=... node scripts/backup.js`. The file goes in `backups/`,
  which git ignores, and the script checks the copy before it reports success.
- To restore: stop the server, then `DATABASE_URL=... node scripts/restore.js backups/<file>.json --yes`.
  Restore replaces all current data, so run it without `--yes` first to see what the file holds.
- Take a backup before every upgrade and once a week while the dispensary is live.

## Roles and store limits
- A role can be limited to certain stores. A login then only sees the stores that both the role and the login allow.
- A district manager is a role limited to the stores they cover, and each login can narrow it further.

## Green Spot CS page
Open `https://<your-app>/cs.html` and enter the Green Spot admin key (`ADMIN_TOKEN`). It shows:
- A setup checklist. Turn features on only after the checklist is complete for that deployment.
- Each store's state, its purchase rules status, and its optional features.
- A note field for every change, and a list of recent changes made by Green Spot.
The page is for Green Spot's team only. Owners cannot open it.

## Optional features (off until Green Spot turns them on)
Each store starts with these off. Only Green Spot's admin or CS team can turn them on, after checking the store is set up. Owners see the current state in Settings.
- **Delivery.** Online customers can only choose delivery when it is on. A delivery is dispatched first, and handed over at the door.
  Turn on: `PUT /api/v1/stores/<id>/features` with `{"delivery": true}`, using the Green Spot admin key (`ADMIN_TOKEN`).
- **State tracking.** Sales queue for the state system. Sending is not connected yet; the queue can be downloaded and entered by hand.
  Turn on with `{"stateTracking": true}` the same way.
These switches use the Green Spot admin key, not owner or support codes, so they still work when `SUPPORT_ACCESS=off`.

## ID checks
- Pickups and deliveries cannot be handed over until the customer's licence is scanned. The scanner types into the prompt, then Enter.
- The check reads the age and expiry, and refuses anyone under the store's age limit or with an expired ID.
- Kept: age, state, expiry date, and the last four characters of the licence number. Not kept: name, full date of birth, or the scan itself.
- Every register sale and every handover needs a scan. The scanner types the ID into a prompt, then Enter.

## Reports
- The Reports screen starts with an owner summary: revenue before tax, sales, average sale, grams, discounts, and the same figures for the period before.
- It also shows each day's revenue, how people paid, top products, busiest times, and new and returning customers. Times use the store's time zone (`STORE_TIMEZONE`, default `America/New_York`).
- Print it, or email it as plain text to any address with "Email this summary".
- **Weekly email.** The owner lists up to five addresses under "Weekly email to". Set `REPORT_CRON_TOKEN` to a long random
  value, then have a free scheduler (for example cron-job.org) send a POST to `https://<your-app>/api/v1/reports/send-weekly`
  every Monday with the header `X-Report-Token: <that value>`. The app has no timer of its own, so the scheduler is required.

## Environment
- `REPORT_CRON_TOKEN`: secret for the weekly summary scheduler. Leave unset to turn that link off.
- `SUPPORT_EMAIL`: shown to owners as the place to get help.
- `STORE_TIMEZONE`: the time zone for report times, for example `America/Los_Angeles`.

## Uptime
Point any free uptime monitor at `https://<your-app>/api/v1/health` and set it to email you when that address stops answering. This tells you when the app is down, but not when the data is wrong.

## Future work
- Metrc and BioTrack connections for state tracking. Not started. Needs the state system accounts and API access first.

## Known gaps
- Customers and staff who forget a password get a reset email, but only after `RESEND_API_KEY` and `EMAIL_FROM` are set.
- Reset emails are limited to 3 per address per hour. Reset limits and sign-in lockouts are in memory, so a restart clears them.
- The console does not yet show a banner while support is signed in. The activity list is the record.
- Delivery addresses must be in the store's state, but which states and ZIP codes allow delivery is not checked. Get a legal review before turning delivery on.
- Sign-in lockout is in memory, so a restart clears it.
- The database saves the whole state after every change. Fine for one dispensary, but review it before a very large store.
