import { api, type Restaurant } from "@/lib/api";
import type { ApiList } from "@/types";
export const restaurantService = {
  search: (params: URLSearchParams, signal?: AbortSignal) => api<ApiList<Restaurant>>(`/api/restaurants/search?${params}`, { signal }),
  detail: (id: string, signal?: AbortSignal) => api<Restaurant>(`/api/restaurants/${encodeURIComponent(id)}`, { signal }),
};
