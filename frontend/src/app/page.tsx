"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Mic, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { api, money, session, type Cart, type Dish, type Restaurant } from "@/lib/api";
import { RestaurantCard } from "@/components/restaurant-card";
import { deduplicateDiscoverFeeds, hasVegetarianDish, type DiscoverFeeds } from "@/services/restaurant.service";
import { useAuthStore } from "@/stores/auth.store";
import { CART_QUERY_KEY } from "@/hooks/use-cart";
import { addDishOptimistically, writeCart } from "@/lib/cart-cache";

type MenuResponse = { dishes: Dish[]; total: number };
type Suggestion = {
  dishId: string;
  name: string;
  description?: string;
  pricePaise: number;
  rating: number;
  isVeg: boolean;
  allergens: string[];
  spiceLevel: number;
  restaurantId: string;
  restaurantName: string;
  city: string;
  etaMinutes: number;
  reason: string;
  imageUrl?: string;
};
type SuggestionsResponse = {
  city: string;
  weatherLine: string;
  reason: string;
  dishes: Suggestion[];
};
const prompts = ["Spicy vegetarian food under â‚¹300", "Jain-friendly food nearby", "Something healthy for dinner", "Best biryani delivered fast"];
const discoverCuisinePicks = [
  { label: "Biryani", query: "biryani", emoji: "ðŸ›", photo: "photo-1563379091339-03246963d96c" },
  { label: "Pizza", query: "pizza", emoji: "ðŸ•", photo: "photo-1579751626657-72bc17010498" },
  { label: "Dosa", query: "dosa", emoji: "ðŸ¥ž", photo: "photo-1630383249896-424e482df921" },
  { label: "Burger", query: "burger", emoji: "ðŸ”", photo: "photo-1568901346375-23c9450c58cd" },
  { label: "North Indian", query: "north indian", emoji: "ðŸ«“", photo: "photo-1546833999-b9f581a1996d" },
  { label: "Chinese", query: "chinese", emoji: "ðŸ¥¡", photo: "photo-1563245372-f21724e3856d" },
  { label: "Dessert", query: "dessert", emoji: "ðŸ°", photo: "photo-1488477181946-6428a0291777" },
];

export default function Home() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const client = useQueryClient();
  const [prompt, setPrompt] = useState("");
  const selectedCuisine = searchParams.get("q")?.trim().toLowerCase() ?? "";
  const data = useQuery({ queryKey: ["discover-feeds"], staleTime: 60_000, queryFn: () => api<DiscoverFeeds>("/api/restaurants/discover") });
  const feeds = data.data;
  const selectedCity = useAuthStore(state => state.user?.city?.trim() || "Bengaluru");
  const suggestionsQuery = useQuery({
    queryKey: ["suggestions", selectedCity, searchParams.get("mockTime"), searchParams.get("mockWeather")],
    staleTime: 60_000,
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ city: selectedCity });
      const mockTime = searchParams.get("mockTime");
      const mockWeather = searchParams.get("mockWeather");
      if (mockTime) params.set("mockTime", mockTime);
      if (mockWeather) params.set("mockWeather", mockWeather);
      return api<SuggestionsResponse>(`/api/suggestions?${params}`, { signal });
    },
  });
  const addSuggestion = useMutation({
    mutationFn: (dish: Suggestion) => api<Cart>("/api/cart/items", {
      method: "POST",
      body: JSON.stringify({ dishId: dish.dishId, quantity: 1 }),
    }),
    onMutate: async dish => {
      await client.cancelQueries({ queryKey: CART_QUERY_KEY });
      const previous = client.getQueryData<Cart>(CART_QUERY_KEY) ?? null;
      writeCart(client, addDishOptimistically(previous, {
        _id: dish.dishId,
        name: dish.name,
        price: dish.pricePaise,
        allergens: dish.allergens,
        isVeg: dish.isVeg,
        spiceLevel: dish.spiceLevel,
      }, 1, dish.restaurantId, 0));
      return { previous };
    },
    onSuccess: data => { writeCart(client, data); toast.success("Added to your cart."); },
    onError: (error, _dish, context) => {
      writeCart(client, context?.previous ?? null);
      toast.error(error instanceof Error ? error.message : "Could not add this dish.");
    },
  });
  const sections = useMemo(() => feeds ? deduplicateDiscoverFeeds(feeds, selectedCity) : null, [feeds, selectedCity]);
  const vegCandidates = (sections?.vegetarian ?? []).slice(0, 8);
  const vegQuery = useQuery({
    queryKey: ["discover-pure-veg", vegCandidates.map(item => item.id || item._id)],
    enabled: Boolean(sections),
    staleTime: 300_000,
    queryFn: async () => {
      const verified = await Promise.all(vegCandidates.map(async restaurant => {
        return await hasVegetarianDish(restaurant, async (restaurantId, page) =>
          api<MenuResponse>(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu?page=${page}&limit=50`),
        ) ? restaurant : null;
      }));
      return verified.filter((restaurant): restaurant is Restaurant => Boolean(restaurant));
    },
  });
  const cuisineQuery = useQuery({ queryKey: ["discover-cuisines"], staleTime: 300_000, queryFn: ({ signal }) => api<string[]>("/api/restaurants/categories", { signal }) });
  const allRestaurants = useMemo(() => {
    const unique = new Map<string, Restaurant>();
    for (const restaurant of [
      ...(sections?.popular ?? []), ...(sections?.fastest ?? []),
      ...(sections?.budget ?? []), ...(sections?.vegetarian ?? []),
    ]) unique.set(restaurant.id || restaurant._id || restaurant.name, restaurant);
    return [...unique.values()];
  }, [sections]);
  const topRated = useMemo(() => [...(sections?.popular ?? [])].sort((a, b) => b.rating - a.rating), [sections]);
  const ask = (value: string) => { if (value.trim()) router.push(`/genie?prompt=${encodeURIComponent(value.trim())}`); };
  const add = (dish: Suggestion) => {
    if (!session.access) {
      router.push(`/login?next=${encodeURIComponent("/")}`);
      return;
    }
    addSuggestion.mutate(dish);
  };
  const section = (eyebrow: string, title: string, items: Restaurant[] | undefined, href: string, pending = data.isPending, horizontal = false) => <section className={`restaurant-section discover-section ${horizontal ? "discover-rail-section" : ""}`}><div className="discover-section-heading"><div><div className="eyebrow">{eyebrow}</div><h2>{title}</h2></div><Link href={href} className="text-link">See all <ArrowUpRight size={15}/></Link></div>{pending ? <div className={horizontal ? "discover-restaurant-rail" : "discover-restaurant-grid"} role="status" aria-label="Loading restaurants">{Array.from({ length: 4 }, (_, index) => <div className="restaurant-skeleton" key={index}><div/><span/><i/><i/></div>)}</div> : items?.length ? <div className={horizontal ? "discover-restaurant-rail" : "discover-restaurant-grid"}>{items.slice(0, horizontal ? 8 : 12).map((item, index) => <RestaurantCard key={item.id || item._id} restaurant={item} index={index} discoverFeatured featuredCity={selectedCity}/>)}</div> : <p className="empty-inline">No matching restaurants are available right now.</p>}</section>;
  return <main className="discover-page">
    <section className="discover-hero">
      <div className="discover-hero-copy"><div className="eyebrow">GOOD FOOD, CLOSE BY</div><h1>What sounds <em>good?</em></h1><p>Find a new favourite in just a few taps.</p>
        <div className="discover-search"><Search size={20}/><input value={prompt} onChange={event => setPrompt(event.target.value)} onKeyDown={event => { if (event.key === "Enter") ask(prompt); }} aria-label="Describe what you are craving" placeholder="Search cravings, dishes, or moods"/><button className="voice-small" aria-label="Open voice ordering" onClick={() => router.push("/genie?voice=1")}><Mic size={19} strokeWidth={2.2}/></button><button className="prompt-send" aria-label="Ask Genie" onClick={() => ask(prompt)}><ArrowUpRight size={19}/></button></div>
        <span className="discover-city-chip">📍 {selectedCity} first</span>
      </div>
    </section>
    <section className="discover-cuisine-section"><div className="discover-section-heading"><div><h2>Pick your craving</h2><p>Good things start with one delicious idea.</p></div><Link href="/restaurants" className="text-link">All cuisines <ArrowUpRight size={15}/></Link></div>
      {cuisineQuery.isError ? <div className="page-error" role="alert">Could not load cuisine categories. <button className="text-link" onClick={() => void cuisineQuery.refetch()}>Try again</button></div> : cuisineQuery.isPending ? <div className="cuisine-rail cuisine-loading" role="status" aria-label="Loading cuisines">{Array.from({ length: 7 }, (_, index) => <div className="cuisine-skeleton" key={index}/>)}</div> : <div className="cuisine-rail">{discoverCuisinePicks.map((cuisine, index) => <Link key={cuisine.query} href={`/search?q=${encodeURIComponent(cuisine.query)}`} className={`cuisine-pick ${selectedCuisine === cuisine.query ? "selected" : ""}`} aria-current={selectedCuisine === cuisine.query ? "page" : undefined}><span className={`cuisine-pick-photo cuisine-photo-${index}`} style={{ backgroundImage: `linear-gradient(180deg, #0000 42%, #1b17116b), url(https://images.unsplash.com/${cuisine.photo}?auto=format&fit=crop&w=300&q=78)` }}>{cuisine.emoji}</span><strong>{cuisine.label}</strong></Link>)}</div>}
    </section>
    {section("QUICKER DELIVERIES", "Fastest near you", sections?.fastest, "/search?sort=fastest", data.isPending, true)}
    {section("TOP RATED", "Worth every bite", topRated, "/restaurants")}
    {section("BUDGET FRIENDLY", "Great meals under ₹300", sections?.budget, "/search?sort=price")}
    {section("ALL RESTAURANTS", "More to love nearby", allRestaurants, "/restaurants")}
    {vegQuery.isError && <div className="page-error" role="alert">Could not verify vegetarian menus. <button className="text-link" onClick={() => void vegQuery.refetch()}>Try again</button></div>}
    {section("VEGETARIAN PICKS", "Veg favourites", vegQuery.data, "/search?vegOnly=true", data.isPending || Boolean(sections) && vegQuery.isPending)}
    <section className="restaurant-section suggestion-section discover-suggestion-section"><div className="discover-section-heading"><div><div className="eyebrow">ABHI KE LIYE PERFECT</div><h2>Right now, <em>this hits.</em></h2></div></div>{suggestionsQuery.isPending ? <div className="suggestion-loading" role="status"><div/><div/><div/></div> : suggestionsQuery.isError ? <p className="empty-inline">Suggestions are unavailable right now.</p> : suggestionsQuery.data?.dishes.length ? <><p className="suggestion-weather">{suggestionsQuery.data.weatherLine}</p><div className="suggestion-grid">{suggestionsQuery.data.dishes.map(dish => <article className="suggestion-card" key={dish.dishId}>{dish.imageUrl && <img className="suggestion-photo" src={dish.imageUrl} alt="" loading="lazy"/>}<div><span className="eyebrow">{dish.restaurantName} · {dish.city}</span><h3>{dish.name}</h3><p>{dish.reason}</p><div className="suggestion-meta"><b>{money(dish.pricePaise)}</b><span>★ {dish.rating.toFixed(1)}</span><span>{dish.etaMinutes} min</span></div></div><button className="button button-coral" disabled={addSuggestion.isPending} onClick={() => add(dish)}>{addSuggestion.isPending ? "Adding…" : "＋ Add"}</button></article>)}</div></> : <p className="empty-inline">No safe suggestions are available right now.</p>}</section>
  </main>;
}
