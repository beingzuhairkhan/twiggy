"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, ArrowUpRight, CakeSlice, ChefHat, CircleAlert, CookingPot, Fish, Flame, Heart, IceCream, Leaf, MapPin, Mic, RefreshCw, Salad, Sandwich, Search, Soup, Sparkles, Star, Utensils, UtensilsCrossed, type LucideIcon } from "lucide-react";
import { Lottie } from "lottie-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { api, money, session, type Cart, type Dish, type Restaurant } from "@/lib/api";
import { RestaurantCard } from "@/components/restaurant-card";
import { Spinner } from "@/components/shell";
import { deduplicateDiscoverFeeds, hasVegetarianDish, type DiscoverFeeds } from "@/services/restaurant.service";
import { useAuthStore } from "@/stores/auth.store";
import { writeCart } from "@/lib/cart-cache";
import foodDeliveryAnimation from "./food-delivery-animation.json";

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
const prompts = ["Spicy vegetarian food under ₹300", "Jain-friendly food nearby", "Something healthy for dinner", "Best biryani delivered fast"];
const cuisineIcon = (name: string, index: number): LucideIcon => {
  const value = name.toLowerCase();
  if (value.includes("biryani")) return UtensilsCrossed;
  if (value.includes("dosa")) return CookingPot;
  if (value.includes("burger") || value.includes("fast food")) return Sandwich;
  if (value.includes("chinese") || value.includes("thai")) return Soup;
  if (value.includes("dessert") || value.includes("bakery")) return CakeSlice;
  if (value.includes("ice cream")) return IceCream;
  if (value.includes("healthy")) return Salad;
  if (value.includes("north indian") || value.includes("punjabi")) return ChefHat;
  if (value.includes("seafood") || value.includes("fish")) return Fish;
  if (value.includes("south indian")) return CookingPot;
  if (value.includes("street food")) return Sandwich;
  if (value.includes("pizza") || value.includes("italian")) return Utensils;
  return [UtensilsCrossed, Soup, ChefHat, CookingPot, Sandwich][index % 5];
};
const promptIcon = (value: string): LucideIcon => /spicy/i.test(value) ? Flame : /jain/i.test(value) ? Leaf : /healthy/i.test(value) ? Heart : UtensilsCrossed;
const titleCase = (name: string) => name.toLowerCase().replace(/\b[a-z]/g, letter => letter.toUpperCase());

export default function Home() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const client = useQueryClient();
  const [prompt, setPrompt] = useState("");
  const [suggestionAddState, setSuggestionAddState] = useState<Record<string, "adding" | "added">>({});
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
    onSuccess: (data, dish) => {
      writeCart(client, data);
      setSuggestionAddState(current => ({ ...current, [dish.dishId]: "added" }));
      window.setTimeout(() => {
        setSuggestionAddState(current => {
          if (current[dish.dishId] !== "added") return current;
          const next = { ...current };
          delete next[dish.dishId];
          return next;
        });
      }, 1200);
      toast.success("Added to your cart.");
    },
    onError: (error, dish) => {
      setSuggestionAddState(current => {
        const next = { ...current };
        delete next[dish.dishId];
        return next;
      });
      toast.error(error instanceof Error ? error.message : "Could not add this dish.");
    },
  });
  const sections = useMemo(() => feeds ? deduplicateDiscoverFeeds(feeds, selectedCity) : null, [feeds, selectedCity]);
  const vegCandidates = (sections?.vegetarian ?? []).slice(0, 8);
  const vegQuery = useQuery({
    queryKey: ["discover-pure-veg", vegCandidates.map(item => item.id || item._id)],
    enabled: Boolean(sections),
    staleTime: 300_000,
    retry: false,
    queryFn: async () => {
      const verified: Restaurant[] = [];
      for (const restaurant of vegCandidates) {
        if (await hasVegetarianDish(restaurant, async (restaurantId, page) =>
          api<MenuResponse>(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu?page=${page}&limit=50`),
        )) verified.push(restaurant);
        if (verified.length === 4) break;
      }
      return verified;
    },
  });
  const cuisineQuery = useQuery({ queryKey: ["discover-cuisines"], staleTime: 300_000, queryFn: ({ signal }) => api<string[]>("/api/restaurants/categories", { signal }) });
  const cuisines = cuisineQuery.data ?? [];
  const ask = (value: string) => { if (value.trim()) router.push(`/genie?prompt=${encodeURIComponent(value.trim())}`); };
  const add = (dish: Suggestion) => {
    if (!session.access) {
      router.push(`/login?next=${encodeURIComponent("/")}`);
      return;
    }
    setSuggestionAddState(current => ({ ...current, [dish.dishId]: "adding" }));
    addSuggestion.mutate(dish);
  };
  const section = (eyebrow: string, title: string, items: Restaurant[] | undefined, href: string, pending = data.isPending, showCityNote = false) => <section className="restaurant-section"><div className="section-heading"><div><div className="eyebrow">{eyebrow}</div><h2>{title}</h2></div><Link href={href} className="text-link">See all <ArrowRight size={15}/></Link></div>{showCityNote && selectedCity && <p className="discover-city-note"><MapPin size={14}/>{selectedCity} first</p>}{pending ? <div className="loading-page"><Spinner/> Finding live restaurant picks</div> : items?.length ? <div className="restaurant-grid">{items.slice(0, 4).map((item, index) => <RestaurantCard key={item.id || item._id} restaurant={item} index={index} discoverHome/>)}</div> : <div className="discover-empty-note"><CircleAlert size={17}/><span>No matching restaurants are available right now.</span></div>}</section>;
  return <div className="discover-page"><section className="hero"><div className="hero-copy"><div className="eyebrow">A LITTLE MAGIC FOR YOUR NEXT MEAL</div><h1>Good food.<br/><em>Great mood.</em><br/>One Genie.</h1><p>Tell Genie what you’re craving. We’ll find the perfect meal.</p><div className="hero-prompt"><Search size={19}/><Sparkles size={16} className="discover-search-sparkle"/><input value={prompt} onChange={event => setPrompt(event.target.value)} onKeyDown={event => { if (event.key === "Enter") ask(prompt); }} aria-label="Describe what you are craving" placeholder="What are you in the mood for?"/><button className="voice-small" aria-label="Open voice ordering" onClick={() => router.push("/genie?voice=1")}><Mic size={19} strokeWidth={2.2}/></button><button className="prompt-send" aria-label="Ask Genie" onClick={() => ask(prompt)}><ArrowUpRight size={19}/></button></div><div className="prompt-suggestions">{prompts.map(value => { const Icon = promptIcon(value); return <button key={value} onClick={() => ask(value)}><Icon size={15} strokeWidth={2}/>{value}</button>; })}</div></div><div className="hero-art" aria-label="Animated food plate"><div className="hero-art-caption"><span>FRESHLY MADE</span><strong>MADE FOR YOU</strong></div><div className="hero-lottie"><Lottie src={foodDeliveryAnimation} loop autoplay /></div></div></section>
    <section className="category-section"><div className="section-heading"><div><div className="eyebrow">FROM YOUR LIVE MENU</div><h2>What sounds <em>good?</em></h2></div><Link href="/restaurants" className="text-link"><span>All restaurants</span><ArrowRight size={15}/></Link></div>{cuisineQuery.isError ? <div className="page-error" role="alert"><CircleAlert size={16}/> Could not load cuisine categories. <button className="discover-retry" onClick={() => void cuisineQuery.refetch()}><RefreshCw size={13}/> Retry</button></div> : cuisineQuery.isPending ? <div className="loading-page"><Spinner/> Loading live cuisines</div> : cuisines.length ? <div className="category-grid">{cuisines.map((cuisine, index) => <Link key={cuisine} href={`/search?q=${encodeURIComponent(cuisine)}`} className={`category-card ${selectedCuisine === cuisine.toLowerCase() ? "selected" : ""}`} aria-current={selectedCuisine === cuisine.toLowerCase() ? "page" : undefined}><span className={`category-image category-tone-${index % 6}`} aria-hidden="true">{(() => { const Icon = cuisineIcon(cuisine, index); return <Icon size={25} strokeWidth={1.8}/>; })()}</span><span className="category-label"><strong>{titleCase(cuisine)}</strong><ArrowUpRight size={13}/></span></Link>)}</div> : !data.isPending ? <p className="empty-inline">Cuisine categories will appear when restaurants are available.</p> : null}</section>
    <section className="restaurant-section suggestion-section"><div className="section-heading"><div><div className="eyebrow">ABHI KE LIYE PERFECT</div><h2>Right now, <em>this hits.</em></h2></div></div>{suggestionsQuery.isPending ? <div className="loading-page"><Spinner/> Finding the perfect picks</div> : suggestionsQuery.isError ? <p className="empty-inline">Suggestions are unavailable right now.</p> : suggestionsQuery.data?.dishes.length ? <><p className="suggestion-weather">{suggestionsQuery.data.weatherLine}</p><div className="suggestion-grid">{suggestionsQuery.data.dishes.map(dish => { const addState = suggestionAddState[dish.dishId]; return <article className="suggestion-card" key={dish.dishId}><div><span className="eyebrow">{dish.restaurantName} · {dish.city}</span><h3>{dish.name}</h3><p>{dish.reason}</p><div className="suggestion-meta"><b>{money(dish.pricePaise)}</b><span><Star size={13} fill="currentColor"/> {dish.rating.toFixed(1)}</span><span>{dish.etaMinutes} min</span></div></div><button className="button button-coral" disabled={addState === "adding"} onClick={() => add(dish)}>{addState === "adding" ? "Adding…" : addState === "added" ? "Added" : "＋ Add"}</button></article>; })}</div></> : <p className="empty-inline">No safe suggestions are available right now.</p>}</section>
    {section("POPULAR NEAR YOU", "Popular picks.", sections?.popular, "/restaurants", data.isPending, true)}
    {section("QUICKER DELIVERIES", "Fastest delivery.", sections?.fastest, "/search?sort=fastest")}
    {section("EASY ON YOUR BUDGET", "Budget-friendly.", sections?.budget, "/search?sort=price")}
    {vegQuery.isError && <div className="page-error" role="alert"><CircleAlert size={16}/> Could not verify vegetarian menus. <button className="discover-retry" onClick={() => void vegQuery.refetch()}><RefreshCw size={13}/> Retry</button></div>}
    {section("VEGETARIAN PICKS", "Veg favourites.", vegQuery.data, "/search?vegOnly=true", data.isPending || Boolean(sections) && vegQuery.isPending)}
    {data.isError && <div className="page-error" role="alert"><CircleAlert size={16}/> {data.error.message} <button className="discover-retry" onClick={() => void data.refetch()}><RefreshCw size={13}/> Retry</button></div>}
    <section className="genie-banner"><div className="eyebrow">NOT SURE? THAT’S WHAT GENIE IS FOR.</div><h2>A little craving<br/><em>goes a long way.</em></h2><p>Tell Genie the mood, your budget and what to avoid.</p><Link href="/genie" className="button button-dark">Meet your Genie <ArrowUpRight size={16}/></Link></section>
  </div>;
}
