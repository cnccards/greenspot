# Green Spot: one page for buyers

## What it is
Green Spot is a cannabis point of sale, online ordering, and compliance system for Michigan dispensaries. One login runs the counter, the pickup queue, the online store, the cash drawer, the owner's numbers, and the grower portal.

## What you can check yourself
Every item below is in the live demo. Open it at the demo page and run the automatic walkthrough.

1. **Growers post product, and the store decides.** A grower posts a lot. The store accepts it, and it can't be sold until the lab result comes back as a pass.
2. **Customers order online.** A customer creates an account, confirms age 21 or over, and orders for curbside pickup or parking spot pickup.
3. **Staff run the pickup.** Staff see the order on the queue, hand it over, check the ID, and take the payment.
4. **Split payments.** A customer can plan cash plus debit. Staff take the planned split at pickup, with tax.
5. **Returns and refunds.** A return goes back on the card, and the terminal approval code is saved with it.
6. **Cancellations put stock back.** An order the store can't fill is cancelled, the stock returns to the shelf, and the reason is logged.
7. **The owner sees net numbers.** Revenue is shown after returns, with the payment mix.
8. **End-of-day cash count.** The drawer is counted with a float left in it, and the deposit to take to the bank is shown.
9. **Stores can't see each other.** A second store's login sees none of the first store's orders or customers. The walkthrough checks this on every run.

## What's built in for Michigan
- Purchase limits of 2.5 oz per transaction, with no more than 15 g of concentrate, enforced on online orders.
- Edibles sell by the package, with a per-transaction milligram limit that the store confirms with the state. Until it is confirmed, edibles cannot be sold at that store.
- Counter sales: a voided sale puts its stock back, and a lot with a failed lab result cannot be sold.
- Tax at 16.6% in total: the 10% excise plus the 6% sales tax.
- Age 21 and over, checked at every handover.
- Delivery needs the store to confirm the state's approval first, and each delivery order needs the customer's consent.

## Proof you can check
- **Full export:** the owner can download every record as a file at any time.
- **Tamper-evident compliance log:** each entry is chained to the one before it, so changes can be detected.
- **Automatic tests:** the repository holds 346 automated tests and 56 smoke checks. The walkthrough runs this isolation check on every demo run.

## What we don't claim yet
- **Metrc connection:** built, but not yet proven against the state's sandbox. Until it is, sales are not sent to the state.
- **Uptime history:** the status page counts since the last restart. A long-term record needs an outside monitor.
- **Customer reviews:** none yet. We're looking for pilot stores.
- **Medical sales:** the medical tax rate and the separate Metrc accounts are for the store and the state to confirm.

## Next step
Pilot one Michigan store. We set it up together, time the switch, and show the side-by-side check on your own history. See [why switch](why-switch.md) for the full comparison.
