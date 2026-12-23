"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api, money, type Dish, type Restaurant } from "@/lib/api";
import { getFavorites, type Favorite } from "@/lib/favorites";
import { FavoriteButton } from "@/components/favorite-button";
import { RestaurantCard } from "@/components/restaurant-card";
import { PageTitle, Spinner } from "@/components/shell";

export default function Favorites() {
  const query = useQuery({ queryKey: ["favorite-items"], queryFn: async () => {
    const favorites = await getFavorites();
    const entries: Favorite[] = [...favorites.restaurantIds.map(id => ({ kind: "restaurant" as const, id })), ...favorites.dishIds.map(id => ({ kind: "dish" as const, id }))];
    const resolved = await Promise.all(entries.map(async item => { try { return { item, value: item.kind === "restaurant" ? await api<Restaurant>(`/api/restaurants/${encodeURIComponent(item.id)}`) : await api<Dish>(`/api/dishes/${encodeURIComponent(item.id)}`) }; } catch { return null; } }));
    return { restaurants: resolved.filter(x => x?.item.kind === "restaurant").map(x => x!.value as Restaurant), dishes: resolved.filter(x => x?.item.kind === "dish").map(x => x!.value as Dish), stale: resolved.filter(x => x === null).length };
  } });
  const restaurants = query.data?.restaurants ?? [];
  const dishes = query.data?.dishes ?? [];
  const hasItems = restaurants.length + dishes.length > 0;
  return <div className="inner-page"><PageTitle eyebrow="THE ONES TO COME BACK TO" title="Your favourites." subtitle="Your saved restaurants and dishes, synced to your account."/>
    {query.isPending ? <div className="loading-page"><Spinner/> Loading saved favourites</div> : query.isError ? <div className="page-error" role="alert">{query.error instanceof Error ? query.error.message : "Could not load favourites."} <button className="text-link" onClick={() => void query.refetch()}>Try again</button></div> : !hasItems ? <div className="empty-state"><h2>Your favourites list is ready.</h2><p>Save a restaurant or dish with the heart button.</p><Link href="/restaurants" className="button button-coral">Explore restaurants</Link></div> : <>
      {query.data?.stale ? <div className="page-error" role="status">{query.data.stale} saved item(s) are no longer available or permitted by your profile.</div> : null}
      {restaurants.length > 0 && <section className="favorite-section"><h2>Restaurants</h2><div className="restaurant-grid">{restaurants.map((restaurant, index) => <RestaurantCard key={restaurant.id || restaurant._id} restaurant={restaurant} index={index}/>)}</div></section>}
      {dishes.length > 0 && <section className="favorite-section"><h2>Dishes</h2><div className="dish-list">{dishes.map(dish => <article className="dish-card favorite-dish" key={dish._id}><FavoriteButton kind="dish" id={dish._id}/><div className="dish-card-body"><div className="veg-indicator"><span className={dish.isVeg ? "veg" : "nonveg"}/>{dish.isVeg ? "VEG" : "NON-VEG"}</div><strong>{dish.name}</strong><p>{dish.description || ""}</p><p className="dish-allergens">{dish.allergens.length ? `Contains: ${dish.allergens.join(", ")}` : "Allergen information was not supplied."}</p><div className="dish-card-foot"><b>{money(dish.price)}</b><Link className="text-link" href={`/restaurants/${dish.restaurantId}`}>View menu</Link></div></div></article>)}</div></section>}
    </>}
  </div>;
}
