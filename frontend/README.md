# Twiggy Genie frontend

Next.js App Router frontend for the NestJS backend in `../backend`.

## Run locally

1. Start the backend with MongoDB and Redis. Seed the restaurant dataset if needed.
2. Copy `.env.example` to `.env.local`, set `NEXT_PUBLIC_API_URL` to the backend origin, and allow the frontend origin in backend `CORS_ORIGINS`.
3. Run `npm install`, then `npm run dev`.

The real backend is the default. No mock order placement is included. Authentication uses tab-scoped session storage because the backend returns bearer tokens and does not issue HttpOnly cookies. Contract details and integration gaps are in `docs/BACKEND_INTEGRATION.md`.

## Routes

- `/` and `/discover`: food discovery
- `/restaurants`, `/restaurants/[id]`, and `/search`: restaurant filters, menus, dish details, and cart adds
- `/genie`: backend agent chat, tool traces, voice controls, and current-tab conversation restoration
- `/cart` and `/checkout`: backend-synced cart, price preview, and explicit order confirmation
- `/orders`, `/orders/[id]`: history, validated reorder, and SSE status tracking
- `/favorites`: device-local saved restaurants and dishes
- `/login`, `/signup`, `/onboarding`, `/profile`, and `/settings`

## Checks

- `npm run test` runs frontend API and favorites helper unit tests.
- `npm run lint` runs ESLint.
- `npm run typecheck` runs TypeScript.
- `npm run build` runs the production build.
