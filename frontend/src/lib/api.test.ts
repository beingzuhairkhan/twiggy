import { afterEach, describe, expect, it, vi } from "vitest";
import { api, money } from "./api";
import { hasFavorite, setFavorite, type Favorites } from "./favorites";

describe("frontend API helpers", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("formats paise amounts without losing decimals", () => { expect(money(12550)).toBe("₹125.5"); expect(money(12575)).toBe("₹125.75"); expect(money(0)).toBe("₹0"); });
  it("calls the configured API and parses a successful response", async () => { const call = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ items: ["one"] }) }); vi.stubGlobal("fetch", call); await expect(api("/api/example")).resolves.toEqual({ items: ["one"] }); expect(call.mock.calls[0][0]).toMatch(/\/api\/example$/); });
  it("normalizes backend error envelopes", async () => { vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 422, json: async () => ({ error: { code: "CART_EMPTY", message: "Your cart is empty." } }) })); await expect(api("/api/example")).rejects.toMatchObject({ message: "Your cart is empty.", status: 422, code: "CART_EMPTY" }); });
  it("recognizes restaurant favorites from server data", () => { const data: Favorites = { restaurantIds: ["r1"], dishIds: [] }; expect(hasFavorite(data, { kind: "restaurant", id: "r1" })).toBe(true); expect(hasFavorite(data, { kind: "restaurant", id: "r2" })).toBe(false); });
  it("recognizes dish favorites from server data", () => { const data: Favorites = { restaurantIds: [], dishIds: ["d1"] }; expect(hasFavorite(data, { kind: "dish", id: "d1" })).toBe(true); expect(hasFavorite(data, { kind: "dish", id: "d2" })).toBe(false); });
  it("sends favorite updates to the authenticated backend route", async () => { const call = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ restaurantIds: ["r1"], dishIds: [] }) }); vi.stubGlobal("fetch", call); await setFavorite({ kind: "restaurant", id: "r1" }, true); expect(call.mock.calls[0][0]).toMatch(/\/api\/users\/favorites$/); expect(JSON.parse(call.mock.calls[0][1].body)).toEqual({ kind: "restaurant", id: "r1", saved: true }); });
});
