# Twiggy Genie backend

NestJS API for food discovery, safe cart/order management, voice, and per-user MCP sessions.

## Requirements and local start

- Node.js 20+
- MongoDB 7+
- Redis 7+ for distributed rate limits and BullMQ order transitions
- Copy `.env.example` to `.env`, replace both JWT secrets, and configure provider keys as needed.
- `npm ci`, then `npm run start:dev`

In local development Redis may be unavailable: the service logs degraded operation, rate limits fail open, and no in-process order timer is started. Production requires a healthy Redis connection and fails during startup if it is missing or unreachable.

## API

- `POST /api/auth/signup`, `/api/auth/login`, `/api/auth/refresh`, `/api/auth/logout`, `GET /api/auth/me`
- `GET/PATCH /api/users/profile`
- Restaurants/search/menu, dishes, cart, and orders are under `/api`; authenticated routes derive user identity from the access token. Restaurant discovery and cuisine lists are available at `/api/restaurants/discover` and `/api/restaurants/categories`.
- `POST /api/eval/token` accepts `{ diet, allergens, city, budget }` and returns `{ token }`. It creates an isolated evaluation profile and is disabled in production unless explicitly enabled.
- `POST /mcp` is Streamable HTTP MCP. Send `Authorization: Bearer <access-token>`. Eight tools are registered: search_restaurants, get_menu, add_to_cart, view_cart, preview_order, place_order, track_order, cancel_order.
- `POST /api/voice/transcribe`, `/api/voice/speak`, and `/api/voice/chat` use the Sarvam adapter and the same order guardrails. Authenticated chat history supports `GET /api/voice/conversations`, `GET /api/voice/conversations/:id`, and `DELETE /api/voice/conversations/:id`.
- `GET /api/events/stream` streams authenticated, user-scoped events over SSE; send the access token in the `Authorization` header (for example, with `fetch` streaming).
- `GET /health`, `/health/live`, and `/health/ready`; Swagger UI is `/api/docs`.

All amounts persisted or compared as prices are integer paise. Cart prices are read from MongoDB, never accepted from clients. Search, menus, cart, preview, and placement enforce dietary/allergen rules in services. Restaurant and dish descriptions are escaped and fenced as untrusted data.

Placing an order requires an unexpired, single-use confirmation bound to authenticated user, cart ID/version/hash, and full pricing snapshot. Idempotency keys protect concurrent and repeated submissions. Orders move through delayed BullMQ jobs; failed terminal jobs are copied to the lifecycle DLQ. Orders above the configured high-value threshold require an explicit confirmation.

## Data import

Place the dataset directory at `../twiggy_genie_v1` or set `TWIGGY_DATASET_DIR`. The importer expects 120 restaurants, 3,000 dishes and 40 intent records. It uses idempotent MongoDB `bulkWrite` upserts keyed by source IDs and verifies persisted counts before reporting `realDataLoaded: true`.

- `npm run seed:validate`: validate source data and verify database counts without writing.
- `npm run seed`: import/upsert data and verify persisted counts.
- `npm run seed:reset`: replace the source-ID records with the validated dataset.
- `npm run migrate:cart-index`: run once against an existing database before using carts; replaces the legacy one-cart-per-user index with one active cart per user.
- `npm run migrate:catalog-indexes`: create the restaurant and dish indexes used by the optimized search and menu queries.
- `npm run migrate:conversation-history`: remove the legacy seven-day conversation TTL index so saved chats persist.

Catalog seed writes invalidate the shared Redis catalog cache. Validation does not invent or substitute demo rows. Seed commands need MongoDB; seed reports identify source validation, imported counts, verification counts, and errors separately.

## Configuration and resilience

See `.env.example` for supported variables. MongoDB, Redis, Groq, Gemini, and Sarvam calls use bounded connection/request timeouts. Groq is primary; Gemini is attempted only after transient Groq failures, with bounded exponential retry and jitter. Permanent provider errors are returned without fallback.

Redis powers rate limits for auth, evaluation, API areas, MCP requests/tools, agent and voice. Throttled HTTP requests include `Retry-After`; local Redis outages are logged without crashing development. Request logs are structured Pino records containing request ID, user ID when authenticated, path, status, duration, and error code; request bodies, tokens, and provider credentials are not logged.

## Verification

- `npm test -- --runInBand`
- `npm run build`
- `npm run seed:validate`
- `npm run run-evaluations` runs real services and writes `eval-report.json`; it requires a reachable database and configured AI provider. Do not treat an unavailable run as a passing evaluation.

Docker Compose provides MongoDB, Redis, health checks, and the backend service. Run `docker compose up --build` after preparing `.env` and mounting the dataset.
