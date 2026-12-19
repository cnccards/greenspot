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

## Known gaps
- Customers and staff who forget a password get a reset email, but only after `RESEND_API_KEY` and `EMAIL_FROM` are set.
- Reset emails are limited to 3 per address per hour. Reset limits and sign-in lockouts are in memory, so a restart clears them.
- The console does not yet show a banner while support is signed in. The activity list is the record.
- Sign-in lockout is in memory, so a restart clears it.
- The database saves the whole state after every change. Fine for one dispensary, but review it before a very large store.
