# Backend integration

This document reflects the NestJS source in `backend/src` (not a guessed client contract). The backend global prefix is configured by `API_PREFIX` and defaults to `/api`. It listens on port 3000 by default. The frontend uses `NEXT_PUBLIC_API_URL` as the origin only, for example `http://localhost:3000`.

## Authentication and shared behavior

- Signup: `POST /api/auth/signup`, JSON `{ name, email, password, phone?, address?, city?, dietaryPreference?, allergens?, defaultBudget? }`; returns `{ accessToken, refreshToken }`.
- Login: `POST /api/auth/login`, JSON `{ email, password }`; returns the same token pair.
- Refresh: `POST /api/auth/refresh`, JSON `{ refreshToken }`; returns a rotated token pair. Refresh tokens are single-use and token reuse revokes the family.
- Logout: authenticated `POST /api/auth/logout`, JSON `{ refreshToken? }`; returns `{ success: true }`.
- Current user: authenticated `GET /api/auth/me` or `GET /api/users/profile`; returns the user document with password hash removed. User fields include `_id`, `name`, `email`, optional phone/address/city/diet, `allergens`, optional `defaultBudget` (paise), `preferredCuisines`, and optional `spicePreference` (0–3).
- Update profile: authenticated `PATCH /api/users/profile` using the writable fields from `UpdateProfileDto`. Dietary values are `veg`, `nonveg`, `jain`, and `eggetarian`.
- Auth is JWT Bearer auth. Access JWT duration and refresh duration are configurable; defaults are 15 minutes and 30 days. Tokens are returned in JSON, not cookies. The frontend keeps them in tab-scoped `sessionStorage` because the backend currently requires bearer tokens and has no HttpOnly-cookie session interface. They are not persisted in localStorage.
- Protected endpoints return a JSON error envelope `{ success: false, error: { code, message, requestId?, details? } }`. Request bodies are validated with whitelist and forbidden extra fields. REST requests use the configured API prefix. CORS must explicitly allow the frontend origin through backend `CORS_ORIGINS`.

## Discovery and menu

- `GET /api/restaurants` and `GET /api/restaurants/search` require a bearer token. Query filters supported by `RestaurantSearchQueryDto`: `q` (restaurant name/cuisine/description or available dish name, max 160 chars), `sortBy` (`rating`, `deliveryFee`, `name`, `eta`), `city`, `cuisine`, `vegOnly`, `minRating`, `maxPrice` (paise), `jainFriendly`, `maxSpiceLevel`, `excludeAllergens[]`, `maxEtaMinutes`, `openOnly`, `page`, `limit` (max 50), `deliveryLat`, and `deliveryLng`.
- Search returns `{ items, total, page, limit }`. Each item is a `RestaurantView`: `{ id, name, description, cuisine, city, address?, rating, isOpen, openingHours?, deliveryFee, minimumOrderAmount, averagePreparationTime, eta: { totalMinutes, isEstimate }, injectionFlagged? }`. Monetary amounts are integer paise. The controller derives the authenticated user diet and allergens and the service filters restaurant candidates accordingly.
- `GET /api/restaurants/:id` returns the same `RestaurantView` (not the full Mongo restaurant schema).
- `GET /api/restaurants/:id/menu` accepts restaurant filters plus `category`; it returns `{ restaurant, dishes, total, page, limit }`. It filters unavailable dishes in the repository and applies user diet/allergen checks. `GET /api/dishes/:id` returns one dish after profile guardrails. Dish prices are integer paise; dishes expose `isAvailable`, diet flags, allergens, spice level, category, and optional `imageUrl`.
- Restaurant text search and available dish-name search are database-backed through `q`; result sorting is supported through `sortBy`. There is still no category discovery/autocomplete endpoint. The frontend debounces the query and requests server-side paginated results.
- Restaurant views omit `hasVegOptions` and `hasJainOptions` even though those fields exist in the Mongo schema. The UI does not claim those badges from response data.

## Cart and checkout

- `GET /api/cart` returns an active cart document or `null`.
- `POST /api/cart/items`, JSON `{ dishId, quantity (1–10), customizations?: Record<string,string>, expectedVersion? }`.
- `PATCH /api/cart/items/:dishId`, JSON `{ quantity (0–10), expectedVersion? }`; zero removes the item.
- `DELETE /api/cart/items/:dishId` removes one item; `DELETE /api/cart` clears the active cart.
- Cart documents contain item snapshots and `subtotal`, `deliveryFee`, `tax`, `total`, `version`; amounts are paise. Backend prices are authoritative and cart writes emit `cart.updated`.
- There is no REST preview route. The implemented preview uses MCP Streamable HTTP at `POST /mcp` with an authenticated, initialized MCP session and `tools/call` `{ name: "preview_order", arguments: { deliveryAddress?, specialInstructions? } }`. Its structured result includes `confirmationId`, `cartSummary`, restaurant/ETA, rupee-valued `pricing`, `expiresAt`, optional `highValueNotice`, and instructions. MCP tool amounts are rupees (unlike REST amounts).
- `POST /api/orders` accepts `{ confirmationId, idempotencyKey, explicitHighValueConfirmation? }`. It returns `{ orderId, orderNumber, total, status }` (REST `total` is stored in paise). The backend atomically consumes an unexpired confirmation bound to cart identity/version/hash and pricing. High-value confirmation is required when the preview says so. The client only calls placement after an explicit checkbox and button action. Automatic retry is disabled for this request.
- `GET /api/orders?page=&limit=` returns `{ items, total, page, limit }`; `GET /api/orders/:id` returns the owned order document; `GET /api/orders/:id/tracking` returns `{ orderNumber, status, statusHistory, estimatedDeliveryTime?, latestUpdate? }`.
- `POST /api/orders/:id/cancel` accepts `{ reason }`. Only `PLACED` and `ACCEPTED` orders are cancellable.

## Genie, MCP, voice, and events

- Genie chat: authenticated `POST /api/voice/chat`, JSON `{ message, conversationId? }`; response `{ conversationId, reply, state, toolTraces, toolResults? }`. Conversation context is persisted by the backend. The stream endpoint reports actual tool lifecycle events while tools run, then sends the same completed result.
- MCP is Streamable HTTP at `POST /mcp` (outside the `/api` prefix). Initialize with JSON-RPC `initialize`, capture `Mcp-Session-Id`, send `notifications/initialized`, then call tools. The registered tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`; their schemas are in `backend/src/mcp/mcp-tool-registry.service.ts`. Tool output is JSON in `structuredContent` and/or text content. This UI uses MCP only for order preview; chat itself calls the backend agent chat endpoint.
- SSE: authenticated `GET /api/events/stream`, with `Authorization: Bearer <access-token>`. Named events include `order.created`, `order.accepted`, `order.preparing`, `order.out_for_delivery`, `order.delivered`, `order.cancelled`, `cart.updated`, `agent.tool.started`, `agent.tool.completed`, and `agent.message.delta`; a `heartbeat` is sent every 15 seconds. The tracking page reads SSE using `fetch` so it can set the bearer header and refreshes tracking from REST after stream reconnect.
- A Socket.IO `/events` namespace also exists. Its auth token is passed in handshake auth or an Authorization header. Clients must emit `subscribe:order` with `{ orderId }`. SSE is used here; a dedicated Socket.IO client dependency is not needed for the implemented routes.
- Voice: authenticated `POST /api/voice/speak`, JSON `{ text }`, returns `{ audioBase64, format: "wav" }`. `POST /api/voice/transcribe` accepts a raw `audio/wav`, `audio/mpeg`, `audio/webm`, or `audio/ogg` body, maximum 5 MB. The optional `x-conversation-id` header continues the authenticated account's current Genie conversation. Nest registers a route-scoped raw parser before the controller; the controller also keeps the legacy `{ audio: Buffer }` shape. Text chat is available through `POST /api/voice/chat`; `POST /api/voice/chat/stream` returns SSE `status`, per-tool `tool_trace` lifecycle events (`running`, `completed`, `failed`), `message`, or generic `error` events. Agent generation is one-shot and is not cancelled when the client disconnects.

## Integration gaps

- Favorites are stored as restaurant/dish ID arrays on the authenticated user. `GET /api/users/favorites` and `PUT /api/users/favorites` (body `{ kind, id, saved }`) are protected by the JWT guard, per-user ownership, DTO validation, and the users profile rate limit. The frontend reads and updates these routes with optimistic rollback and revalidates each item through profile-filtered endpoints.
- Search accepts `q` and `sortBy` on the restaurant search response; there is no separate autocomplete/category endpoint. Search suggestions are therefore limited to live search results.
- There is no conversation history list/read endpoint. The frontend stores the current visible conversation and ID in tab-scoped session storage so it can restore the current tab. It cannot list or restore other backend conversations or show server-generated titles.
- The SSE chat route streams real tool lifecycle events as tools begin and finish, then delivers the completed agent response. It does not stream model tokens. A disconnect stops delivery but does not cancel agent/provider work.
- Voice uses the route-scoped raw-audio parser described above. Voice transcription can continue the current conversation with the optional `x-conversation-id` header. Speech synthesis returns base64 WAV audio.
- Backend restaurant/dish schemas have no reliable restaurant image field in the `RestaurantView`; dish `imageUrl` is optional. Current food artwork is decorative UI styling and does not change restaurant/dish data.
- Reorder checks each saved dish through `GET /api/dishes/:id` and then adds it through the authoritative cart API, which rechecks current availability, pricing, diet, and allergens. Partial failures are reported; the UI never restores old prices.
- No test user, backend credentials, database, or AI provider availability is assumed. Real API mode is the default; no mock order success is implemented.

## Operational notes

- REST cart, restaurant, dish, and order money values are integer paise. MCP tool results are rupees. Convert only at the API boundary; `money()` accepts paise.
- `GET /api/restaurants` and `GET /api/restaurants/search` are authenticated. Signed-out discovery therefore cannot load restaurant results from this backend.
- The web client holds access and refresh tokens in tab-scoped `sessionStorage`, since the API returns bearer tokens and does not provide an HttpOnly cookie session. This is the compatible option currently available; XSS prevention remains essential.
- SSE has no event ID or replay support. On reconnect the tracking screen calls `GET /api/orders/:id/tracking` to recover the current backend-confirmed status.
- The backend's agent can emit tool events, but its response is non-streaming. Genie displays the completed `toolTraces` returned by `POST /api/voice/chat`, without simulating token streaming.

## Environment

`frontend/.env.example` documents the frontend origin variables. There is no mock mode or mock success path; all user-visible restaurant, cart, favorite, and order data comes from the API.
