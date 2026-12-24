"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Heart } from "lucide-react";
import { ApiError, session } from "@/lib/api";
import { getFavorites, hasFavorite, setFavorite, type Favorite, type Favorites } from "@/lib/favorites";

export function FavoriteButton({ kind, id, discoverStyle = false }: Favorite & { discoverStyle?: boolean }) {
  const client = useQueryClient();
  const favorite: Favorite = { kind, id };
  const query = useQuery({ queryKey: ["favorites"], queryFn: getFavorites, enabled: Boolean(session.access), staleTime: 15_000 });
  const saved = hasFavorite(query.data, favorite);
  const mutation = useMutation({
    mutationFn: (next: boolean) => setFavorite(favorite, next),
    onMutate: async next => {
      await client.cancelQueries({ queryKey: ["favorites"] });
      const previous = client.getQueryData<Favorites>(["favorites"]);
      const previousItems = client.getQueryData<{ restaurants: { id?: string; _id?: string }[]; dishes: { _id: string }[]; stale: number }>(["favorite-items"]);
      client.setQueryData<Favorites>(["favorites"], current => { const value = current ?? { restaurantIds: [], dishIds: [] }; const key = kind === "restaurant" ? "restaurantIds" : "dishIds"; const ids = new Set(value[key]); if (next) ids.add(id); else ids.delete(id); return { ...value, [key]: [...ids] }; });
      if (!next && previousItems) client.setQueryData(["favorite-items"], {
        ...previousItems,
        restaurants: kind === "restaurant" ? previousItems.restaurants.filter(item => (item.id || item._id) !== id) : previousItems.restaurants,
        dishes: kind === "dish" ? previousItems.dishes.filter(item => item._id !== id) : previousItems.dishes,
      });
      return { previous, previousItems };
    },
    onError: (error, _next, context) => { client.setQueryData(["favorites"], context?.previous); client.setQueryData(["favorite-items"], context?.previousItems); toast.error(error instanceof ApiError && error.status === 401 ? "Sign in to save favourites." : "Could not update favourites."); },
    onSuccess: data => {
      client.setQueryData(["favorites"], data);
      toast.success("Favourites updated.");
      void client.invalidateQueries({ queryKey: ["favorite-items"] });
    },
  });
  return <button className={`favorite-toggle ${saved ? "saved" : ""} ${discoverStyle ? "discover-favorite" : ""}`} type="button" aria-label={saved ? "Remove from favourites" : "Save to favourites"} aria-pressed={saved} disabled={mutation.isPending} onClick={() => { if (!session.access) { toast.error("Sign in to save favourites."); return; } mutation.mutate(!saved); }}>{discoverStyle ? <Heart size={17} strokeWidth={1.8} fill={saved ? "currentColor" : "none"}/> : saved ? "♥" : "♡"}</button>;
}