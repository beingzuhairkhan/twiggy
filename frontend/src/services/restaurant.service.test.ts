import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type Restaurant } from "@/lib/api";
import { prioritizeRestaurantsByCity, restaurantService } from "./restaurant.service";

vi.mock("@/lib/api", () => ({ api: vi.fn() }));

const apiMock = vi.mocked(api);
const restaurant = (id: string, city: string) => ({
  id,
  name: id,
  cuisine: "Indian",
  city,
  rating: 4,
  isOpen: true,
  averagePreparationTime: 30,
  deliveryFee: 0,
  minimumOrderAmount: 0,
}) satisfies Restaurant;

afterEach(() => vi.clearAllMocks());

describe("restaurant location ordering", () => {
  it("prioritizes the selected city and updates the order when that city changes", () => {
    const restaurants = [
      restaurant("pune", "Pune"),
      restaurant("mumbai-1", "Mumbai"),
      restaurant("delhi", "Delhi"),
      restaurant("mumbai-2", "Mumbai"),
    ];

    expect(prioritizeRestaurantsByCity(restaurants, " mUmBaI ").map(item => item.id))
      .toEqual(["mumbai-1", "mumbai-2", "pune", "delhi"]);
    expect(prioritizeRestaurantsByCity(restaurants, "Pune").map(item => item.id))
      .toEqual(["pune", "mumbai-1", "delhi", "mumbai-2"]);
  });

  it("loads every server page before the frontend applies city priority", async () => {
    apiMock.mockImplementation((url) => {
      const page = Number(new URL(url, "http://twiggy.local").searchParams.get("page"));
      const items = page === 1
        ? Array.from({ length: 50 }, (_, index) => restaurant(`r-${index}`, "Delhi"))
        : [restaurant("mumbai", "Mumbai")];
      return Promise.resolve({ items, total: 51, page, limit: 50 } as never);
    });

    const result = await restaurantService.searchAll(new URLSearchParams({ sortBy: "rating" }));

    expect(result.items).toHaveLength(51);
    expect(apiMock).toHaveBeenCalledTimes(2);
    expect(apiMock.mock.calls.map(([url]) => new URL(url, "http://twiggy.local").searchParams.get("page")))
      .toEqual(["1", "2"]);
  });
});
