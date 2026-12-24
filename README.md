# Twiggy Genie

Twiggy Genie is an AI-powered food ordering application with a NestJS backend and a Next.js frontend.

## Run locally

Start the backend from `backend/`:

```bash
npm install
npm run start:dev
```

Start the frontend from `frontend/`:

```bash
npm install
npm run dev
```

Configure backend environment variables and provide the required database and Redis services before starting the application.

## MCP + Genie

- MCP endpoint: `POST /mcp` (Streamable HTTP), bearer token in `Authorization`.
- Create an evaluation user: `curl -X POST http://localhost:3000/api/eval/token -H "Content-Type: application/json" -d '{"diet":"veg","allergens":[],"city":"Bengaluru","budget":400}'`
- MCP tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- Cursor/Claude/Inspector config: URL `http://localhost:3000/mcp`, header `Authorization: Bearer <token>`.
- The agent uses the same MCP registry methods, profile guardrails, integer-paise pricing, and confirmation lifecycle as MCP clients.

## Architecture

`frontend` streams Genie SSE responses and renders tool traces/cart confirmation controls. `backend` owns authenticated MCP sessions, typed Zod tool schemas, Redis caching, MongoDB catalog/cart/order services, and provider tool-calling. The agent deterministically routes constrained discovery requests through search/menu/cart/preview tools, retries a city fallback once, and uses the LLM only for general conversation/tool selection.

## Real evaluation

The 40-intent dataset at `twiggy_genie_v1/intents.json` is the source of truth. Run:

```bash
cd backend
npm run run-evaluations -- 40
```

| Metric | Real result |
| --- | ---: |
| Task success | 40/40 (100%) |
| Constraint violations | 0 |
| Average tool calls | 3.7 |
| Average latency | 260ms |
| Estimated cost | $0.00063681 |

The report is written to `backend/eval-report.json`.
