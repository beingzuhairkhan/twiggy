# Twiggy Genie architecture

```text
Customer UI (Next.js) ── REST/SSE ──> NestJS API ──> MongoDB + Redis/BullMQ
Genie chat ──> Agent ──> MCP tool registry ──> restaurant/menu/cart/order services
External MCP client ── bearer token ──> POST /mcp ──> same tool registry
```

## Main paths

- Commerce REST API: `backend/src/restaurants/restaurants.controller.ts`, `backend/src/menus/menus.controller.ts`, `backend/src/cart/cart.controller.ts`, and `backend/src/orders/orders.controller.ts`.
- MCP: `backend/src/mcp/mcp.controller.ts` owns the HTTP session; `backend/src/mcp/mcp-tool-registry.service.ts` registers `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.
- Genie agent: `backend/src/voice/voice.controller.ts` exposes chat and SSE; `backend/src/ai/agent/genie-agent.service.ts` routes turns and `backend/src/ai/agent/intent-parser.service.ts` detects explicit cart intent.
- Guardrails: `backend/src/ai/guardrails/` contains diet, allergen, budget, tool-policy, and prompt-injection checks. Cart/order services apply the checks again at write time.
- Genie UI: `frontend/src/app/genie/page.tsx` streams messages and traces and shows the current cart and confirmation controls.

## Why `confirmationId` exists

`preview_order` calculates the current cart and creates a short-lived, single-use confirmation bound to that cart and its pricing snapshot. `place_order` requires that ID and rechecks the cart before creating an order. This prevents an agent or client from placing an order from stale pricing or without a user-confirmed preview.

## Live endpoints

- Backend: https://twiggy-awvb.onrender.com
- MCP: https://twiggy-awvb.onrender.com/mcp
- No deployed frontend URL is configured in this repository.
