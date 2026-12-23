import { expect, test, type Page } from "@playwright/test";

const restaurantId = "507f1f77bcf86cd799439011";
const dishId = "507f1f77bcf86cd799439012";
const restaurant = { id: restaurantId, _id: restaurantId, name: "Dosa House", cuisine: "South Indian", city: "Mysuru", description: "Fresh dosa and idli.", rating: 4.6, isOpen: true, averagePreparationTime: 20, deliveryFee: 0, minimumOrderAmount: 0, eta: { totalMinutes: 25, isEstimate: true } };
const dish = { _id: dishId, restaurantId, name: "Masala dosa", description: "Crisp dosa with potato masala", price: 18000, isVeg: true, isJainFriendly: false, containsEgg: false, containsMeat: false, containsFish: false, spiceLevel: 2, allergens: ["dairy"], rating: 4.7, isAvailable: true, category: "Dosa" };
const cart = { _id: "507f1f77bcf86cd799439013", restaurantId, items: [{ dishId, name: "Masala dosa", quantity: 1, unitPriceSnapshot: 18000, itemTotal: 18000, allergens: ["dairy"], isVeg: true, spiceLevel: 2 }], subtotal: 18000, deliveryFee: 0, tax: 900, total: 18900, version: 2 };
const user = { _id: "507f1f77bcf86cd799439014", name: "Asha Rao", email: "asha@example.com", city: "Mysuru", address: "12 Lake Road", allergens: [], preferredCuisines: [] };

async function authenticated(page: Page, path: string) {
  await page.context().addCookies([{ name: "twiggy_session", value: "1", url: "http://127.0.0.1:3100" }]);
  await page.addInitScript(() => { sessionStorage.setItem("twiggy_access", "test-access"); sessionStorage.setItem("twiggy_refresh", "test-refresh"); });
  await page.goto(path);
}

async function apiRoutes(page: Page) {
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith("/auth/me") || path.endsWith("/users/profile")) return route.fulfill({ json: user });
    if (path.endsWith("/users/favorites")) return route.fulfill({ json: { restaurantIds: [], dishIds: [] } });
    if (path.endsWith("/restaurants/search") || path.endsWith("/restaurants")) return route.fulfill({ json: { items: [restaurant], total: 1, page: 1, limit: 50 } });
    if (path.endsWith(`/restaurants/${restaurantId}/menu`)) return route.fulfill({ json: { restaurant, dishes: [dish], total: 1, page: 1, limit: 30 } });
    if (path.endsWith(`/restaurants/${restaurantId}`)) return route.fulfill({ json: restaurant });
    if (path.endsWith(`/dishes/${dishId}`)) return route.fulfill({ json: dish });
    if (path.endsWith("/cart/items") && route.request().method() === "POST") return route.fulfill({ json: { ...cart, items: [{ ...cart.items[0], quantity: 2 }] } });
    if (path.endsWith("/cart/items/" + dishId) && route.request().method() === "PATCH") return route.fulfill({ json: cart });
    if (path.endsWith("/cart")) return route.fulfill({ json: cart });
    if (path.endsWith("/orders") && route.request().method() === "POST") return route.fulfill({ json: { orderId: "507f1f77bcf86cd799439015", orderNumber: "TG-10001", total: 18900, status: "PLACED" } });
    if (path.endsWith("/orders") || path.endsWith("/orders/")) return route.fulfill({ json: { items: [], total: 0, page: 1, limit: 20 } });
    if (path.includes("/orders/") && path.endsWith("/tracking")) return route.fulfill({ json: { status: "PREPARING", statusHistory: [{ status: "PLACED", timestamp: new Date().toISOString() }, { status: "PREPARING", timestamp: new Date().toISOString() }] } });
    if (path.includes("/orders/")) return route.fulfill({ json: { _id: "507f1f77bcf86cd799439015", orderNumber: "TG-10001", status: "PREPARING", total: 18900, items: [{ name: "Masala dosa", quantity: 1, itemTotal: 18000 }], statusHistory: [] } });
    return route.fulfill({ json: {} });
  });
}

test("auth validates and submits against the backend", async ({ page }) => {
  await page.route("**/api/auth/login", route => route.fulfill({ json: { accessToken: "a", refreshToken: "r" } }));
  await page.goto("/login");
  await page.getByLabel("Email address").fill("asha@example.com");
  await page.locator('input[autocomplete="current-password"]').fill("secret123");
  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page).toHaveURL("http://127.0.0.1:3100/");
});

test("search queries server results and offers live suggestions", async ({ page }) => {
  await apiRoutes(page); await authenticated(page, "/search");
  const search = page.getByRole("combobox", { name: "Search restaurants and dishes" });
  await search.fill("dosa");
  await expect(page.getByRole("heading", { name: "Dosa House" })).toBeVisible();
  await expect(search).toHaveAttribute("list", "restaurant-search-suggestions");
});

test("tracking recovers live status from REST", async ({ page }) => {
  await apiRoutes(page);
  await page.route("**/api/events/stream", route => route.abort());
  await authenticated(page, "/orders/507f1f77bcf86cd799439015");
  await expect(page.getByRole("heading", { name: "PREPARING" })).toBeVisible();
  await expect(page.getByText(/Reconnecting to live order updates/)).toBeVisible();
});


test("menu opens dish details and adds a customized dish", async ({ page }) => {
  await apiRoutes(page); await authenticated(page, `/restaurants/${restaurantId}`);
  await page.getByRole("button", { name: "Details" }).click();
  await expect(page.getByRole("heading", { name: "Masala dosa" })).toBeVisible();
  await page.getByLabel("Spice preference for this dish").selectOption("mild");
  await page.getByLabel("Special instructions (optional)").fill("Pack chutney separately");
  await page.getByRole("button", { name: /Add 1/ }).click();
  await expect(page.locator(".success-message")).toContainText("added to your cart");
});

test("cart quantities use backend state", async ({ page }) => {
  await apiRoutes(page); await authenticated(page, "/cart");
  await expect(page.getByRole("heading", { name: "Your cart." })).toBeVisible();
  await page.getByRole("button", { name: "Add one Masala dosa" }).click();
  await expect(page.getByText("₹180").first()).toBeVisible();
});

test("checkout requires preview and explicit confirmation", async ({ page }) => {
  await apiRoutes(page);
  await page.route("**/mcp", async route => {
    const body = route.request().postDataJSON() as { method?: string; id?: string; params?: { name?: string } };
    const result = body.method === "initialize" ? { protocolVersion: "2025-03-26" } : body.method === "tools/call" ? { structuredContent: { confirmationId: "confirm-1", cartSummary: { items: [{ name: "Masala dosa", quantity: 1, itemTotal: 180 }, { name: "Thali", quantity: 1, itemTotal: 2200 }], cartVersion: 2 }, restaurant: { name: "Dosa House", etaMinutes: 25 }, pricing: { subtotal: 2380, deliveryFee: 0, tax: 100, total: 2480 }, expiresAt: new Date(Date.now() + 60_000).toISOString(), highValueNotice: "Extra confirmation required." } } : undefined;
    return route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "mcp-session-id": "mcp-session" }, body: `data: ${JSON.stringify({ jsonrpc: "2.0", id: body.id, result })}\n\n` });
  });
  await authenticated(page, "/checkout");
  await page.getByRole("button", { name: /Get order preview/ }).click();
  await expect(page.getByText("Extra confirmation required.")).toBeVisible();
  await page.getByLabel(/reviewed the restaurant/).check();
  await expect(page.getByRole("button", { name: /Confirm and place order/ })).toBeDisabled();
  await page.getByLabel(/high-value order/).check();
  await page.getByRole("button", { name: /Confirm and place order/ }).click();
  await expect(page.getByText("TG-10001")).toBeVisible();
});

test("Genie streams tool traces and renders restaurant cards", async ({ page }) => {
  await apiRoutes(page);
  await page.route("**/api/voice/chat/stream", route => route.fulfill({ status: 200, headers: { "content-type": "text/event-stream" }, body: ["event: status\ndata: {\"status\":\"running\"}", `event: tool_trace\ndata: ${JSON.stringify({ id: "1-0", tool: "search_restaurants", status: "running" })}`, `event: tool_trace\ndata: ${JSON.stringify({ id: "1-0", tool: "search_restaurants", status: "completed", success: true })}`, `event: message\ndata: ${JSON.stringify({ conversationId: "c1", reply: "Dosa House is a match.", toolTraces: [], toolResults: [{ tool: "search_restaurants", ok: true, result: { restaurants: [{ id: restaurantId, name: restaurant.name, cuisine: restaurant.cuisine, rating: 4.6, etaMinutes: 25, deliveryFee: 0 }] } }] })}`].join("\n\n") + "\n\n" }));
  await authenticated(page, "/genie");
  await page.getByRole("textbox", { name: "Message Genie" }).fill("Find dosa");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("Dosa House is a match.")).toBeVisible();
  await expect(page.getByRole("link", { name: /Dosa House.*South Indian/ })).toBeVisible();
});

test("voice recording transcribes, continues the conversation, and shows Genie response", async ({ page, context }) => {
  await context.grantPermissions(["microphone"]);
  await apiRoutes(page);
  await page.addInitScript(() => {
    class Recorder { mimeType = "audio/webm"; ondataavailable?: (event: { data: Blob }) => void; onstop?: () => void; start() {} stop() { this.ondataavailable?.({ data: new Blob(["voice"], { type: this.mimeType }) }); this.onstop?.(); } }
    Object.defineProperty(window, "MediaRecorder", { value: Recorder });
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } });
  });
  await page.route("**/api/voice/transcribe", route => route.fulfill({ json: { transcription: { text: "Find dosa" }, agent: { conversationId: "voice-c1", reply: "I found Dosa House.", toolTraces: [], toolResults: [] } } }));
  await authenticated(page, "/genie");
  await page.getByRole("button", { name: "Record a voice message" }).click();
  await page.getByRole("button", { name: "Stop recording" }).click();
  await expect(page.getByText("Find dosa").last()).toBeVisible();
  await expect(page.getByText("I found Dosa House.")).toBeVisible();
});

test("favorites call the account favorites API", async ({ page }) => {
  await apiRoutes(page);
  await page.route("**/api/users/favorites", route => route.fulfill({ json: { restaurantIds: route.request().method() === "PUT" ? [restaurantId] : [], dishIds: [] } }));
  await authenticated(page, `/restaurants/${restaurantId}`);
  await page.getByRole("button", { name: "Save to favourites" }).first().click();
  await expect(page.getByRole("button", { name: "Remove from favourites" })).toBeVisible();
});

test("responsive layout fits requested mobile and desktop widths", async ({ page }) => {
  await apiRoutes(page); await authenticated(page, "/");
  for (const width of [1440, 1280, 1024, 768, 390, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});
