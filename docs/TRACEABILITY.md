# Traceability setup: Metrc, BioTrack and the path to a validated integration

Status: research notes, December 2026. Not legal or vendor advice. Items marked **unconfirmed** need a written answer from the vendor or state before we rely on them.

## What we need to be able to do

Green Spot is a POS and pickup product, not a licensed retailer. Each dispensary is the licensee, and each licensee's state tracking system must receive their sales, inventory changes, and transfers. Green Spot connects to the state's system on the licensee's behalf, so it has to be a validated integrator with the tracking vendor.

## Metrc

**What it is.** A seed-to-sale system that state governments contract out. Metrc's own description: it follows plants through growth and harvest to shipment, processing, and sale, using software and RFID hardware.

**How vendors get access (from Metrc's state pages, which vary by state):**
1. Request the API developer documents and submit a company information form (name, address, website, phone, primary and secondary contacts, software name) to Metrc's API team.
2. Attend a Metrc training class and pass its test.
3. Metrc generates a sandbox vendor API key after the API user agreement is approved.
4. Complete a capability assessment in the sandbox (for example, Massachusetts and California require this step).
5. After evaluation, Metrc issues a production vendor API key and adds the company to the state's validated integrator list.

**New York specifically (Metrc NY presentation, October 2025):** email the API team at api-info@metrc.com requesting access for New York. Metrc says approval takes about one business day. Existing integrators on Metrc API v1 must move to **Metrc Connect**. Treat that deck as dated; confirm current steps.

**Sandbox.** Metrc's in-app sandbox is for licensees (set up from the Support menu, ready in 5 to 15 minutes). Vendor sandbox access is separate and comes from step 3 above.

**Known gaps reported by a Maine workgroup** (date unknown, confirm current status): no API for manifests, and CSV uploads fail all-or-nothing. This matters for our delivery manifests, which the handoff says should feed Metrc.

**Cost. Unconfirmed.**
- For licensees: Metrc says pricing scales with licensee sales. Quote per state.
- For Green Spot as a vendor: no public price found for training, certification, sandbox, or integrator fees. One third-party site says sandbox access is paywalled to a higher tier. That is a secondary source; confirm directly.

**Per-state agreements.** Each state has its own API user agreement. Missouri, for example, requires a signed certification application, the user agreement, and online payment before operations begin.

## BioTrack

**What it is.** A seed-to-sale platform used as the state system in some states (for example, New York, with BioTrack-NY), and sold as commercial software in others.

**New York process.** The Office of Cannabis Management is integrating licensee systems with BioTrack-NY. Integrators must complete a validation script, submit a spreadsheet of results to BioTrack, and pass its checks before receiving production access. BioTrack emails completed tickets to integrators, and the state publishes a list.

**Florida.** BioTrack built an API that licensees connect to. The licensee is responsible for the connection, and an internal system must stay integrated with the state system.

**Cost. Unconfirmed.** A review describes BioTrack as pricier than some competitors for small businesses. No public integrator pricing found.

## Other systems mentioned in the handoff

- **Flourish** says it is integrated with Florida's BioTrack system and offers internal seed-to-sale and POS. Shows that a POS can integrate with a state system, but it is a competitor.
- **GrowFlow** says it was approved as a NY BioTrack integrator, for cultivation and manufacturing. Retail approval is not stated.

These are useful as proof that validated integrators exist for POS-adjacent systems. They do not tell us what retail validation requires.

## What to confirm before we commit engineering time

Send these to Metrc (and BioTrack if relevant) in writing:

1. Which state(s) we should start with, and whether a POS for retail needs a different validation from a cultivation or manufacturing tool.
2. Price of the integrator program: training, certification, sandbox, and production key. Any annual fee.
3. Whether the sandbox is free, and for how long.
4. Required sales and inventory endpoints for retail (sales, inventory adjustments, transfers, returns, and destruction).
5. Whether manifests (delivery) are covered and how they're reported.
6. Timeline from application to production key.

## How this maps to the code

- `lib/settings.js` stores the traceability system choice and the encrypted vendor key. It does not connect to Metrc or BioTrack.
- The `Test connection` action returns `adapter_not_implemented`. It never reports a live connection until a real adapter is built and verified in the vendor's sandbox.
- Next: a `lib/integrations/metrc.js` adapter with the sales and inventory calls for the first state, tested against the sandbox once we have credentials.
