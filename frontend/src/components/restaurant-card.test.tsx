import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RestaurantCard } from "./restaurant-card";

const restaurant = { id: "r1", name: "Dosa House", cuisine: "South Indian", city: "Mysuru", rating: 4.6, isOpen: true, averagePreparationTime: 20, deliveryFee: 0, minimumOrderAmount: 0 };
function mount() { const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return render(<QueryClientProvider client={queryClient}><RestaurantCard restaurant={restaurant}/></QueryClientProvider>); }
const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });
afterEach(() => { cleanup(); sessionStorage.clear(); vi.unstubAllGlobals(); });

describe("restaurant card and server favorites", () => {
  it("renders the restaurant city, estimated ETA, and route", () => { mount(); expect(screen.getByRole("heading", { name: "Dosa House" })).toBeTruthy(); expect(screen.getByText("South Indian · Mysuru")).toBeTruthy(); expect(screen.getByText("~20 min ETA")).toBeTruthy(); expect(screen.getByRole("link", { name: "View Dosa House" }).getAttribute("href")).toBe("/restaurants/r1"); });
  it("shows the saved state returned by the favorites API", async () => { sessionStorage.setItem("twiggy_access", "token"); vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ restaurantIds: ["r1"], dishIds: [] }))); mount(); expect(await screen.findByRole("button", { name: "Remove from favourites" })).toBeTruthy(); });
  it("persists an optimistic favorite through the authenticated API", async () => { sessionStorage.setItem("twiggy_access", "token"); const call = vi.fn().mockImplementation((_url, init) => init?.method === "PUT" ? Promise.resolve(json({ restaurantIds: ["r1"], dishIds: [] })) : Promise.resolve(json({ restaurantIds: [], dishIds: [] }))); vi.stubGlobal("fetch", call); mount(); fireEvent.click(await screen.findByRole("button", { name: "Save to favourites" })); await waitFor(() => expect(call.mock.calls.some(args => args[1]?.method === "PUT")).toBe(true)); expect(await screen.findByRole("button", { name: "Remove from favourites" })).toBeTruthy(); });
  it("does not call the favorites endpoint when signed out", () => { const call = vi.fn(); vi.stubGlobal("fetch", call); mount(); fireEvent.click(screen.getByRole("button", { name: "Save to favourites" })); expect(call).not.toHaveBeenCalled(); });
});
