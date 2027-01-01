# Green Spot

**Green Spot** is a cannabis retail operating system focused on smooth spot-number pickup (curbside / express) and direct grower inventory collaboration for specials and deals.

Inspired by modern POS platforms but built for:
- Fast customer check-in with a spot number
- Staff/runner fulfillment queue
- Growers sharing available lots so retailers can build promotions quickly

## Why Green Spot?
The name highlights the core experience: customers get a **spot number**, arrive, and the order comes out. “Green” nods to cannabis while keeping the brand friendly and clear.

## Tech Stack
- Node.js + Express
- PostgreSQL (Render Postgres)
- Simple static frontend (can be upgraded to React/Next.js later)
- Deployed on Render from this GitHub repo

## Local Setup
```bash
npm install
cp .env.example .env
# edit .env with your DATABASE_URL
npm run dev
```

## Render Deployment
1. Create a new Web Service on Render connected to this repo.
2. Runtime: Node
3. Build Command: `npm install`
4. Start Command: `npm start`
5. Add a Postgres database on Render and set `DATABASE_URL` environment variable.
6. Set `PORT` if needed (Render provides it automatically).

## MVP Features
- Customer: place order → receive spot number
- Staff: view queue, look up by spot number, mark fulfilled
- Grower: submit available inventory lots
- Basic deals/specials from grower stock

## Compliance
This is a prototype. Real production use requires Metrc/BioTrack integration, licensed payment processing, and state-specific compliance. Those are intentionally stubbed for now.

## Next Steps
- Add auth
- Real inventory models
- Deals engine
- Metrc integration stubs
- Mobile-friendly UI

## Improvements Applied (batch 1)
- Restricted CORS (set ALLOWED_ORIGINS env var)
- Added Helmet security headers
- Body size limit (1mb) on JSON parser
- Startup environment validation for production
- Request ID middleware for better debugging
- Error responses now include requestId

## Dutchie Closer Work
See `docs/DUTCHIE_ROADMAP.md` for the 35-feature plan to close the gap with Dutchie.
New modules: `lib/loyalty.js` (points earn/redeem), `lib/allotment.js` (purchase limits).
Work continues on the `dutchie-closer` branch.
