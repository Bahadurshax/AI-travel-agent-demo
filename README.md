# Wanderlark Travel: an AI voice travel agent on Speko

Juno is the AI trip concierge of Wanderlark Travel, a fictional boutique travel agency. Juno talks with customers by voice, suggests trips, quotes exact prices and books them. It runs on [Speko](https://docs.speko.ai/) hosted voice agents.

Wanderlark Travel, its trips and its customers are made up for this demo. Payments run in Stripe test mode; no real money moves.

## How it works

- **System prompt:** catalog, departures, seats left, price rules and policies, generated from `content/catalog.json` by `lib/wanderlark/prompt.ts`.
- **Knowledge base:** `content/knowledge/*.md`, uploaded to the Speko agent and searched during calls. These files hold no prices.
- **Booking record:** Speko extracts structured booking fields after each call (see `extractionFields` in `lib/wanderlark/prompt.ts`).
- **Price check:** `lib/wanderlark/pricing.ts` recomputes every total from the catalog. It is the source of truth for any charge.

## Develop

Requires Node 22.18 or newer (runs TypeScript directly).

```bash
npm install
npm run dev          # Next.js web demo on http://localhost:3000
npm test             # pricing and content tests
npm run build:agent  # writes build/agent.json and build/system-prompt.md
```

## Status

- [x] Catalog, demo customers, knowledge files, price calculator, prompt generator
- [ ] Speko agent setup and test conversations
- [ ] Web demo (Next.js)
- [ ] Bookings Google Sheet and Stripe deposit
- [ ] Phone calling
