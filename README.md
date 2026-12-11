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

## Web demo

`npm run dev` serves the voice page at http://localhost:3000. Pick a demo customer and press Talk.

- `POST /api/session` starts a Speko browser session for the Juno agent with that customer's variables and a fresh booking reference. The browser only gets the short-lived transport token.
- `POST /api/tools/quote` and `POST /api/tools/book` are the `get_quote` and `create_booking` webhook tools. Both reprice from the catalog and check the Standard Webhooks signature when `SPEKO_TOOL_SECRET` is set (required in production).
- `GET /api/bookings/{ref}` lets the page show the held booking. Bookings live in server memory for now.

To connect Speko: copy `.env.example` to `.env.local`, fill in the key, secret and a public https URL (Speko must reach the tool routes, so run a tunnel to localhost:3000), then run `npm run setup:speko` once. Upload `content/knowledge/*.md` to the agent's knowledge base in the Speko dashboard.

## Status

- [x] Catalog, demo customers, knowledge files, price calculator, prompt generator
- [x] Web demo: voice page, session route, quote and booking tools
- [ ] Speko agent setup and test conversations (needs the API key)
- [ ] Bookings Google Sheet and Stripe deposit
- [ ] Phone calling
