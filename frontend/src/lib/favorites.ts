import { api } from "@/lib/api";
export type Favorite = { kind: "restaurant" | "dish"; id: string };
export type Favorites = { restaurantIds: string[]; dishIds: string[] };
export const getFavorites = () => api<Favorites>("/api/users/favorites");
export const setFavorite = (favorite: Favorite, saved: boolean) => api<Favorites>("/api/users/favorites", { method: "PUT", body: JSON.stringify({ ...favorite, saved }) });
export const hasFavorite = (favorites: Favorites | undefined, favorite: Favorite) => (favorite.kind === "restaurant" ? favorites?.restaurantIds : favorites?.dishIds)?.includes(favorite.id) ?? false;
