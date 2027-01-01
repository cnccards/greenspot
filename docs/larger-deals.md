# What larger deals ask for

Plain list of what multi-store operators and bigger shops usually require before they sign, with where Green Spot stands today. Facts are from the code as it is now. Items marked "Needs you" are business decisions or outside work, not code.

## Already in the product
- **Several stores under one account, one login per person.** Each store sees only its own data. Staff roles and store access are set per person. Up to 25 stores can be added in one step (`POST /api/v1/stores/batch`). A blocked state adds none of them.
- **Reports across stores.** The leadership report adds up each store and the company total (tested with two stores).
- **Audit trail.** Every sensitive change is logged. Staff and role changes are on `/api/v1/access-changes` and in the compliance record. The compliance record is hash-chained, so later edits show up.
- **Live sign-ins.** An owner can list them and end any sign-in except the one they are using (`/security-center.html`). A new password ends that person's old sign-ins.
- **A company password rule.** The owner can require a longer password and a letter plus a number for new staff logins.
- **Full export and a leaving check.** The owner can export everything and run a check that every part of the business is in the export.
- **Uptime record.** The status page shows the last 30 days of server uptime.
- **Support promise.** Every store question gets a reply within 24 hours, and the CS page tracks it.
- **Michigan delivery and purchase limits** are enforced in the product.

## Missing, and we can build
- **Single sign-on (SSO)** for larger staff teams. Not built. Staff use an email and a password.
- **Written API documentation for outside partners.** `docs/api-reference.md` lists the routes. It is not a partner integration guide.

## Missing, needs you or outside work
- **Written service level (uptime promise).** Needs a decision on the number, plus an outside monitor (free tools exist).
- **Paid hosting plan.** The live site is on Render's free plan, which sleeps and slows down. A bigger chain will ask about this.
- **Security review or SOC 2.** Needs an outside auditor. Not started.
- **Metrc live connection.** Still waiting on the Metrc sandbox and signed agreement.
- **Pricing for multiple stores.** Pricing is still open.
- **Customer references.** Needs stores to run the pilot first.
- **Insurance and contracts.** Need a business decision, and a lawyer if you want one (you've said no attorneys for now).

## The short answer
For larger deals, the two things a buyer will check first are a proven uptime record on paid hosting and a live state filing. Both need outside work, not new features.
