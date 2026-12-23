import { api, type Restaurant } from "@/lib/api";
import type { ApiList } from "@/types";

const SEARCH_PAGE_SIZE = 50;

export function prioritizeRestaurantsByCity(restaurants: readonly Restaurant[], city?: string): Restaurant[] {
  const preferredCity = city?.trim().toLowerCase();
  if (!preferredCity) return [...restaurants];
  return [...restaurants].sort((a, b) => {
    const aIsLocal = (a.city ?? "").trim().toLowerCase() === preferredCity;
    const bIsLocal = (b.city ?? "").trim().toLowerCase() === preferredCity;
    return Number(bIsLocal) - Number(aIsLocal);
  });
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
