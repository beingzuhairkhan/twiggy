"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError, session } from "@/lib/api";
import { getFavorites, hasFavorite, setFavorite, type Favorite, type Favorites } from "@/lib/favorites";

export function FavoriteButton({ kind, id }: Favorite) {
  const client = useQueryClient();
  const favorite: Favorite = { kind, id };
  const query = useQuery({ queryKey: ["favorites"], queryFn: getFavorites, enabled: Boolean(session.access), staleTime: 15_000 });
  const saved = hasFavorite(query.data, favorite);
  const mutation = useMutation({
    mutationFn: (next: boolean) => setFavorite(favorite, next),
    onMutate: async next => {
      await client.cancelQueries({ queryKey: ["favorites"] });
      const previous = client.getQueryData<Favorites>(["favorites"]);
      client.setQueryData<Favorites>(["favorites"], current => { const value = current ?? { restaurantIds: [], dishIds: [] }; const key = kind === "restaurant" ? "restaurantIds" : "dishIds"; const ids = new Set(value[key]); if (next) ids.add(id); else ids.delete(id); return { ...value, [key]: [...ids] }; });
      return { previous };
    },
    onError: (error, _next, context) => { client.setQueryData(["favorites"], context?.previous); toast.error(error instanceof ApiError && error.status === 401 ? "Sign in to save favourites." : "Could not update favourites."); },
    onSuccess: data => {
      client.setQueryData(["favorites"], data);
      void client.invalidateQueries({ queryKey: ["favorite-items"] });
    },
  });
  return <button className={`favorite-toggle ${saved ? "saved" : ""}`} type="button" aria-label={saved ? "Remove from favourites" : "Save to favourites"} aria-pressed={saved} disabled={mutation.isPending} onClick={() => { if (!session.access) { toast.error("Sign in to save favourites."); return; } mutation.mutate(!saved); }}>{saved ? "♥" : "♡"}</button>;
}
