# Twiggy Genie

AI-assisted food discovery and ordering. The backend is NestJS with MongoDB and Redis; the customer app is Next.js.

## Live and demo

- Backend: https://twiggy-awvb.onrender.com
- MCP: `https://twiggy-awvb.onrender.com/mcp`
- No deployed frontend URL is configured in this repository.
- Demo login: `zuhairkhan5134@gmail.com` / `123456789`

## Local setup

1. Copy the example env file and fill local MongoDB/Redis and provider settings. It contains placeholders only, no real secrets.
2. Install dependencies and start the backend:

   ```sh
   cp backend/.env.example backend/.env
   cd backend
   npm install
   npm run start:dev
   ```

3. In another terminal, set `NEXT_PUBLIC_API_URL` to the backend origin, then start the frontend:

   ```sh
   cd frontend
   npm install
   npm run dev
   ```

The env template is [backend/.env.example](backend/.env.example).

## Evaluation access and MCP

Ask the deployed backend for an isolated evaluation user (budget is rupees):

```sh
curl -i -X POST https://twiggy-awvb.onrender.com/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"mumbai","budget":500}'
```

Use the returned token as `Authorization: Bearer <token>`. Send MCP `initialize`, then `notifications/initialized`, then `tools/list` or `tools/call` to `/mcp`. The exact tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.

### Add it to an MCP client

Paste the token returned by the curl command into `YOUR_EVAL_TOKEN` in the local client config. Do not commit a real token.

**Cursor** — add this to project `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-awvb.onrender.com/mcp",
      "headers": { "Authorization": "Bearer YOUR_EVAL_TOKEN" }
    }
  }
}
```

**Claude Desktop** — add this server entry to `claude_desktop_config.json` (the local `mcp-remote` bridge forwards the bearer header):

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y", "mcp-remote", "https://twiggy-awvb.onrender.com/mcp",
        "--header", "Authorization: Bearer YOUR_EVAL_TOKEN"
      ]
    }
  }
}
```

Restart or reload the MCP client after saving its local config.

**Deployment setting:** `EVAL_TOKEN_ENABLED=true` must be set in Render to allow public evaluation-token creation. Keep it disabled when evaluator access is not needed.

## Feature status

| Area | Status | Evidence/limit |
| --- | --- | --- |
| M1 Auth | PASS | Signup/login/profile and user-scoped data were live-tested. |
| M2 Commerce | PASS | Search filters, ETA, closed-restaurant block, and order lifecycle were live-tested. |
| M3 MCP | PASS | Required eight tools were listed and exercised. |
| M4 Genie | PARTIAL | Discovery/cart flows work; fresh eval is 32/40. |
| M5 Guardrails | PASS | Diet/allergen/budget checks passed in the fresh eval (zero violations). |
| M6 Evals | PARTIAL | Fresh 40-intent run is 32/40; see exact report below. |
| G1 Streaming | PASS | Genie message and tool trace SSE were observed. |
| G2 Usual order | PASS | Usual item was suggested; “yes” added it and showed preview without placing an order. |
| G3 Tracking | PASS | User-scoped order status SSE events were observed. |
| Bonus | PARTIAL | Voice and group order were exercised; weather/time suggestions were not all verified live. |

## Fresh evaluation

Run from `backend/` with `npm run run-evaluations -- 40`. Fresh run: **32/40 (80%)**, 8 failed; dietary violations **0**, allergen violations **0**, budget violations **0**, actual confirmation bypasses **0**, average tool calls **1.75**, average latency **222 ms**, estimated cost **$0**. Run time: `2026-12-24T16:44:28.114Z`. Full per-intent output is in `backend/eval-report.json`.

The previous “7 confirmation bypasses” count was a measurement bug: a single-turn check treated a missing confirmation phrase/preview as an order bypass even when no order was placed. The evaluator now counts a bypass only when a successful `place_order` occurs without a successful preview or confirmation request. Seven intents still fail the separate one-turn preview/confirmation expectation, and one fails the high-value confirmation expectation; these remain eval failures, not observed unauthorized orders.

## Walkthrough answers

- A `confirmationId` binds the short-lived preview to the cart version and pricing; `place_order` revalidates it to prevent stale or unconfirmed orders.
- Genie asks when the request is underspecified or needs confirmation; it searches/adds only on an explicit request, and the server enforces the final guardrails.
- One eval failure is intent-05, which expects a second confirmation for a high-value cart. The current fresh run still fails that expectation; it is documented as a failure rather than presented as a pass.

## AI Usage Log

Ye project AI ki madad se banaya gaya hai. Project banane me AI ka use:

| Kaam | AI use hua? | Kaise |
|---|---|---|
| Planning / architecture sochna | Haan | AI se discuss karke design final kiya. |
| Backend code (NestJS, MCP tools, guardrails) | Haan, zyada | AI ne code likhne me madad ki; maine review karke chalaya aur test kiya. |
| Frontend UI (Next.js pages, Genie chat) | Haan, zyada | AI ne UI banane me madad ki; maine dekh kar sudhar karwaye. |
| Bug fix aur testing | Haan | AI se tests aur live checks karwaye; failures pehchaan kar fixes karwaye. |
| Dataset samajhna, eval script | Haan | AI ki madad se. |
| Deploy (Render), env set karna, live check | Nahi | Maine khud kiya. |
| Final faisla kya rakhna hai, kya hatana hai | Nahi | Maine khud liya. |

Tools used: Cursor and OpenAI Codex in ChatGPT for planning, prompts, code, and review. Claude/Copilot ka use is project ke liye verify nahi hai, isliye unhe listed tools me include nahi kiya.

Andaz se code ka bada hissa AI ne likhne me madad ki. Maine review kiya, backend tests aur live checks chalaye, aur failures/partial results ko docs me waise hi rakha.
