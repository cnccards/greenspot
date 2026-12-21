# Laws and facts Green Spot follows (Dec 21, 2026)

What this file is: each rule we use, where we read it, and whether the software enforces it.
What it is not: legal advice. No attorney has reviewed it. Where a rule comes from a secondary source (a vendor or guide, not the state), it says so. Rules we could not confirm are left for the store to answer, and the system does not allow the sale or delivery until the answer is confirmed.

## Michigan delivery

| Rule | Source | Status | Enforced in Green Spot |
|---|---|---|---|
| Delivery is allowed only after the agency approves the licensee's delivery procedure | Mich. Admin. Code R 420.207(1), law.cornell.edu | Read from the rule text | Yes. A store cannot turn on delivery until "Has your state regulator approved your delivery procedure?" is confirmed Yes |
| The approval checklist includes verifying the sale and documenting the customer's consent to delivery | CRA "Marijuana Sales Locations Delivery Procedures Checklist", michigan.gov | Read from the checklist | Yes. Every online delivery order needs the customer's agreement, saved with a time |
| Value received and processed before the delivery employee leaves cannot exceed $3,000 | CRA checklist, michigan.gov | Read from the checklist | Yes. Dispatch refuses a Michigan delivery over $3,000 |
| A delivery vehicle cannot carry more than $5,000 of product at any time | Mich. Admin. Code R 420.207(7)(d), law.cornell.edu | Read from the rule text | Yes, as a confirmation. The driver must confirm the vehicle limit at dispatch, and the run is recorded. The system cannot count vehicle stock |
| Each delivery employee carries an employee identification number, and copies of delivery requests are kept for the agency | Mich. Admin. Code R 420.207(7)(a) and the request-copy rule, law.cornell.edu | Read from the rule text | Yes for the ID. Dispatch needs the driver's name and employee ID, and both are kept on the delivery log. Copies of delivery requests are kept on the order record |
| Delivery procedure rules were being rewritten (public hearing July 23, 2026) | CRA notice, michigan.gov | Rule may change | Rule alerts flag stale rules every 90 days |

## Michigan tracking (Metrc)

| Fact | Source | Status | Enforced in Green Spot |
|---|---|---|---|
| Michigan uses Metrc as its seed-to-sale system | michigan.gov/cra (Adult Use page) | Read from the state page | Yes. Michigan stores connect to Metrc |
| Metrc's public API lists a sales receipts endpoint, POST /sales/v2/receipts, and a Michigan host, api-mi.metrc.com | Metrc Web API documentation, api-mi.metrc.com | Read from the public list | Yes. The sender uses this endpoint |
| Metrc's exact field names and login rules | Metrc's public Michigan API page lists the endpoints only; it shows no field names (checked Dec 21, 2026) | OPEN | Our stand-in checks our best reading. The state sandbox must confirm it before any real sale is sent |
| Michigan keeps medical and adult-use inventory in separate Metrc accounts | Dutchie's Michigan guide (secondary) | Secondary source; confirm with the CRA | No. Open for the store |
| Every product sent needs a state package tag | Metrc design (our build) | Our rule | Yes. A sale with an untagged product is held, not sent |

## Michigan sales limits

| Fact | Source | Status | Enforced in Green Spot |
|---|---|---|---|
| Adult-use sale limit: no more than 2.5 oz per transaction, and no more than 15 g of concentrate | Mich. Admin. Code R 420.506(3), law.cornell.edu (rule text) | Read from the rule text | Yes. The Michigan limit is 70 g per online order, and concentrate is capped at 15 g |
| Adult-use tax: a 10% excise, plus 6% sales tax on the price that already includes the excise, for 16.6% in total | michigan.gov/taxes (MRE 10% and 6% sales tax); Revenue Administrative Bulletin 2019-17 (sales tax includes the excise) | Read from michigan.gov and the bulletin | Yes. Confirming a Michigan store's tax rules rejects any rate other than 16.6% |
| Adult-use buyers must be 21 or older | Michigan adult-use law (secondary summaries) | Secondary | Yes. Age is checked at every handover |
| THCA counts toward the THC definition when above 0.3% | CRA press release, Dec 15, 2026 | Read from the CRA | No. Open for product setup |

## Rules that stop a sale or delivery until the store confirms them
- Store rules (age, limits, tax, delivery approval) must be confirmed by the store and checked by Green Spot CS before sales open.
- Medical sales and medical delivery stay closed until CS confirms the registry check and the delivery answer.
- Nebraska's proposed medical limit stays off until the Governor signs.

## Open items: now tracked in the CS page ("Open items" tab)
Each item has an owner. Platform checks are closed by Green Spot CS with a note and a source. Store answers are answered by the customer admin, then confirmed by CS. Items are listed in `lib/open-items.js`.

## Open, owned by the store or the state
1. Confirm the Metrc field names and login in the Michigan sandbox (the public docs do not show them).
2. Michigan medical tax rate: the store confirms it with the state, since medical sales are not covered by the excise.
4. Confirm Michigan medical rules, if the store sells medical.
5. Confirm New York's tracking system with the state (not selling there now).
