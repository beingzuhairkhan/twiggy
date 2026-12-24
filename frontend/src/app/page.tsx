"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Mic, Search } from "lucide-react";
import { Lottie } from "lottie-react";
import { useMemo, useState } from "react";
import { api, type Dish, type Restaurant } from "@/lib/api";
import { RestaurantCard } from "@/components/restaurant-card";
import { Spinner } from "@/components/shell";
import { deduplicateDiscoverFeeds, hasPureVegetarianMenu, type DiscoverFeeds } from "@/services/restaurant.service";
import { useAuthStore } from "@/stores/auth.store";
import foodDeliveryAnimation from "./food-delivery-animation.json";

type MenuResponse = { dishes: Dish[]; total: number };
const prompts = ["Spicy vegetarian food under ₹300", "Jain-friendly food nearby", "Something healthy for dinner", "Best biryani delivered fast"];
const cuisineEmojis: Record<string, string> = {
  biryani: "🍛", "north indian": "🫓", "south indian": "🥞", chinese: "🥡", italian: "🍝",
  mexican: "🌮", desserts: "🍰", dessert: "🍨", cafe: "☕", "fast food": "🍔",
  seafood: "🐟", mughlai: "🍗", punjabi: "🥘", continental: "🥗", thai: "🍜",
  japanese: "🍣", "street food": "🥙", bakery: "🥐", indian: "🍲",
};
const cuisineFallback = ["🍛", "🥗", "🍜", "🍕", "🥘", "🍰", "🥙", "🍲"];
const titleCase = (name: string) => name.toLowerCase().replace(/\b[a-z]/g, letter => letter.toUpperCase());
const cuisineEmoji = (name: string, index: number) => cuisineEmojis[name.toLowerCase()] ?? cuisineFallback[index % cuisineFallback.length];

export default function Home() {
  const router = useRouter(); const [prompt, setPrompt] = useState("");
  const data = useQuery({ queryKey: ["discover-feeds"], staleTime: 60_000, queryFn: () => api<DiscoverFeeds>("/api/restaurants/discover") });
  const feeds = data.data;
  const selectedCity = useAuthStore(state => state.user?.city?.trim() || "Bengaluru");
  const sections = useMemo(() => feeds ? deduplicateDiscoverFeeds(feeds, selectedCity) : null, [feeds, selectedCity]);
  const vegCandidates = (sections?.vegetarian ?? []).slice(0, 8);
  const vegQuery = useQuery({
    queryKey: ["discover-pure-veg", vegCandidates.map(item => item.id || item._id)],
    enabled: Boolean(sections),
    staleTime: 300_000,
    queryFn: async () => {
      const verified = await Promise.all(vegCandidates.map(async restaurant => {
        return await hasPureVegetarianMenu(restaurant, async (restaurantId, page) =>
          api<MenuResponse>(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu?page=${page}&limit=50`),
        ) ? restaurant : null;
      }));
      return verified.filter((restaurant): restaurant is Restaurant => Boolean(restaurant));
    },
  });
  const cuisineQuery = useQuery({ queryKey: ["discover-cuisines"], staleTime: 300_000, queryFn: ({ signal }) => api<string[]>("/api/restaurants/categories", { signal }) });
  const cuisines = cuisineQuery.data ?? [];
  const ask = (value: string) => { if (value.trim()) router.push(`/genie?prompt=${encodeURIComponent(value.trim())}`); };
  const section = (eyebrow: string, title: string, items: Restaurant[] | undefined, href: string, pending = data.isPending) => <section className="restaurant-section"><div className="section-heading"><div><div className="eyebrow">{eyebrow}</div><h2>{title}</h2></div><Link href={href} className="text-link">See all <ArrowUpRight size={15}/></Link></div>{selectedCity && <p className="search-scope-note">Showing {selectedCity} first; other cities follow and are labelled on each card.</p>}{pending ? <div className="loading-page"><Spinner/> Finding live restaurant picks</div> : items?.length ? <div className="restaurant-grid">{items.slice(0, 4).map((item, index) => <RestaurantCard key={item.id || item._id} restaurant={item} index={index}/>)}</div> : <p className="empty-inline">No matching restaurants are available right now.</p>}</section>;
  return <div className="discover-page"><section className="hero"><div className="hero-copy"><div className="eyebrow">A LITTLE MAGIC FOR YOUR NEXT MEAL</div><h1>Good food.<br/><em>Great mood.</em><br/>One Genie.</h1><p>Tell Genie what you’re craving. We’ll find the perfect meal.</p><div className="hero-prompt"><Search size={19}/><input value={prompt} onChange={event => setPrompt(event.target.value)} onKeyDown={event => { if (event.key === "Enter") ask(prompt); }} aria-label="Describe what you are craving" placeholder="What are you in the mood for?"/><button className="voice-small" aria-label="Open voice ordering" onClick={() => router.push("/genie?voice=1")}><Mic size={19} strokeWidth={2.2}/></button><button className="prompt-send" aria-label="Ask Genie" onClick={() => ask(prompt)}><ArrowUpRight size={19}/></button></div><div className="prompt-suggestions">{prompts.map(value => <button key={value} onClick={() => ask(value)}>{value}</button>)}</div></div><div className="hero-art" aria-label="Animated food plate"><div className="hero-art-caption"><span>FRESHLY MADE</span><strong>MADE FOR YOU</strong></div><div className="hero-lottie"><Lottie src={foodDeliveryAnimation} loop autoplay /></div></div></section>
    <section className="category-section"><div className="section-heading"><div><div className="eyebrow">FROM YOUR LIVE MENU</div><h2>What sounds <em>good?</em></h2></div><Link href="/restaurants" className="text-link"><span>All restaurants</span><ArrowUpRight size={15}/></Link></div>{cuisineQuery.isError ? <div className="page-error" role="alert">Could not load cuisine categories. <button className="text-link" onClick={() => void cuisineQuery.refetch()}>Try again</button></div> : cuisineQuery.isPending ? <div className="loading-page"><Spinner/> Loading live cuisines</div> : cuisines.length ? <div className="category-grid">{cuisines.map((cuisine, index) => <Link key={cuisine} href={`/search?q=${encodeURIComponent(cuisine)}`} className="category-card"><span className={`category-image category-tone-${index % 6}`} aria-hidden="true">{cuisineEmoji(cuisine, index)}</span><span className="category-label"><strong>{titleCase(cuisine)}</strong><ArrowUpRight size={13}/></span></Link>)}</div> : !data.isPending ? <p className="empty-inline">Cuisine categories will appear when restaurants are available.</p> : null}</section>
    {section("POPULAR NEAR YOU", "Popular picks.", sections?.popular, "/restaurants")}
    {section("QUICKER DELIVERIES", "Fastest delivery.", sections?.fastest, "/search?sort=fastest")}
    {section("EASY ON YOUR BUDGET", "Budget-friendly.", sections?.budget, "/search?sort=price")}
    {vegQuery.isError && <div className="page-error" role="alert">Could not verify vegetarian menus. <button className="text-link" onClick={() => void vegQuery.refetch()}>Try again</button></div>}
    {section("VEGETARIAN PICKS", "Veg favourites.", vegQuery.data, "/search?vegOnly=true", data.isPending || Boolean(sections) && vegQuery.isPending)}
    {data.isError && <div className="page-error" role="alert">{data.error.message} <button className="text-link" onClick={() => void data.refetch()}>Try again</button></div>}
    <section className="genie-banner"><div className="eyebrow">NOT SURE? THAT’S WHAT GENIE IS FOR.</div><h2>A little craving<br/><em>goes a long way.</em></h2><p>Tell Genie the mood, your budget and what to avoid.</p><Link href="/genie" className="button button-dark">Meet your Genie <ArrowUpRight size={16}/></Link></section>
  </div>;
}
