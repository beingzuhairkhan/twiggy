import { api, type Dish, type Restaurant } from "@/lib/api";
import type { ApiList } from "@/types";

const SEARCH_PAGE_SIZE = 50;

export type DiscoverFeeds = { popular: Restaurant[]; fastest: Restaurant[]; budget: Restaurant[]; vegetarian: Restaurant[] };
export type DiscoverSections = DiscoverFeeds;

export function prioritizeRestaurantsByCity(restaurants: readonly Restaurant[], city?: string): Restaurant[] {
  const preferredCity = city?.trim().toLowerCase();
  if (!preferredCity) return [...restaurants];
  return [...restaurants].sort((a, b) => {
    const aIsLocal = (a.city ?? "").trim().toLowerCase() === preferredCity;
    const bIsLocal = (b.city ?? "").trim().toLowerCase() === preferredCity;
    return Number(bIsLocal) - Number(aIsLocal);
  });
}

export function deduplicateDiscoverFeeds(feeds: DiscoverFeeds, city?: string): DiscoverSections {
  const seen = new Set<string>();
  const result = { popular: [], fastest: [], budget: [], vegetarian: [] } as DiscoverSections;
  for (const section of ["popular", "fastest", "budget", "vegetarian"] as const) {
    const prioritized = prioritizeRestaurantsByCity(feeds[section], city);
    const unique = prioritized.filter(restaurant => {
      const id = restaurant.id || restaurant._id;
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    result[section] = unique.length
      ? unique
      : prioritized.filter((restaurant, index, items) => {
        const id = restaurant.id || restaurant._id;
        return Boolean(id) && items.findIndex(item => (item.id || item._id) === id) === index;
      });
  }
  return result;
}

export async function hasVegetarianDish(
  restaurant: Restaurant,
  loadMenu: (restaurantId: string, page: number) => Promise<{ dishes: Dish[]; total: number }>,
): Promise<boolean> {
  const id = restaurant.id || restaurant._id;
  if (!id) return false;
  const first = await loadMenu(id, 1);
  const pageCount = Math.ceil(first.total / 50);
  const remaining = await Promise.all(
    Array.from({ length: pageCount - 1 }, (_, index) => loadMenu(id, index + 2)),
  );
  return [first, ...remaining].flatMap(page => page.dishes).some(dish =>
    dish.isVeg && !dish.containsEgg && !dish.containsMeat && !dish.containsFish,
  );
}

export async function hasPureVegetarianMenu(
  restaurant: Restaurant,
  loadMenu: (restaurantId: string, page: number) => Promise<{ dishes: Dish[]; total: number }>,
): Promise<boolean> {
  const id = restaurant.id || restaurant._id;
  if (!id) return false;
  const first = await loadMenu(id, 1);
  if (!first.total || first.dishes.length !== Math.min(first.total, 50)) return false;
  const pageCount = Math.ceil(first.total / 50);
  const remaining = await Promise.all(
    Array.from({ length: pageCount - 1 }, (_, index) => loadMenu(id, index + 2)),
  );
  const dishes = [first, ...remaining].flatMap(page => page.dishes);
  return dishes.length === first.total && dishes.every(dish =>
    dish.isVeg && !dish.containsEgg && !dish.containsMeat && !dish.containsFish,
  );
}

export const restaurantService = {
  searchAll: async (params: URLSearchParams, signal?: AbortSignal): Promise<ApiList<Restaurant>> => {
    const firstPageParams = new URLSearchParams(params);
    firstPageParams.set("page", "1");
    firstPageParams.set("limit", String(SEARCH_PAGE_SIZE));
    const firstPage = await api<ApiList<Restaurant>>(`/api/restaurants/search?${firstPageParams}`, { signal });
    const pageCount = Math.ceil(firstPage.total / SEARCH_PAGE_SIZE);
    if (pageCount <= 1) return firstPage;

    const remainingPages = await Promise.all(
      Array.from({ length: pageCount - 1 }, (_, index) => {
        const pageParams = new URLSearchParams(firstPageParams);
        pageParams.set("page", String(index + 2));
        return api<ApiList<Restaurant>>(`/api/restaurants/search?${pageParams}`, { signal });
      }),
    );

    return { ...firstPage, items: [firstPage, ...remainingPages].flatMap(page => page.items) };
  },
  search: (params: URLSearchParams, signal?: AbortSignal) => api<ApiList<Restaurant>>(`/api/restaurants/search?${params}`, { signal }),
  detail: (id: string, signal?: AbortSignal) => api<Restaurant>(`/api/restaurants/${encodeURIComponent(id)}`, { signal }),
};
