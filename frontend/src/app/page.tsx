"use client";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Mic2, Search, UtensilsCrossed } from "lucide-react";
import { useState } from "react";
import { api, type Restaurant } from "@/lib/api";
import { RestaurantCard } from "@/components/restaurant-card";
import { Spinner } from "@/components/shell";

type Feed = { items: Restaurant[]; total: number };
const prompts = ["Spicy vegetarian food under ₹300", "Jain-friendly food nearby", "Something healthy for dinner", "Best biryani delivered fast"];
export default function Home() {
  const router = useRouter(); const [prompt, setPrompt] = useState("");
  const data = useQuery({ queryKey: ["discover-feeds"], staleTime: 60_000, queryFn: async () => {
    const [popular, fastest, budget, vegetarian] = await Promise.all([
      api<Feed>("/api/restaurants?limit=24&sortBy=rating"), api<Feed>("/api/restaurants/search?limit=24&sortBy=eta"),
      api<Feed>("/api/restaurants/search?limit=24&sortBy=deliveryFee"), api<Feed>("/api/restaurants/search?limit=24&vegOnly=true&sortBy=rating"),
    ]);
    return { popular: popular.items, fastest: fastest.items, budget: budget.items, vegetarian: vegetarian.items };
  } });
  const feeds = data.data;
  const cuisineQuery = useQuery({ queryKey: ["discover-cuisines"], staleTime: 300_000, queryFn: async ({ signal }) => { const first = await api<{ items: Restaurant[]; total: number }>("/api/restaurants/search?page=1&limit=50&sortBy=name", { signal }); const pages = Math.ceil(first.total / 50); const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, index) => api<{ items: Restaurant[] }>(`/api/restaurants/search?page=${index + 2}&limit=50&sortBy=name`, { signal }))); return [...new Set([first, ...rest].flatMap(result => result.items.map(item => item.cuisine).filter(Boolean)))].sort((a, b) => a.localeCompare(b)); } });
  const cuisines = cuisineQuery.data ?? [];
  const ask = (value: string) => { if (value.trim()) router.push(`/genie?prompt=${encodeURIComponent(value.trim())}`); };
  const section = (eyebrow: string, title: string, items: Restaurant[] | undefined, href: string) => <section className="restaurant-section"><div className="section-heading"><div><div className="eyebrow">{eyebrow}</div><h2>{title}</h2></div><Link href={href} className="text-link">See all <ArrowUpRight size={15}/></Link></div>{data.isPending ? <div className="loading-page"><Spinner/> Finding live restaurant picks</div> : items?.length ? <div className="restaurant-grid">{items.slice(0, 4).map((item, index) => <RestaurantCard key={item.id} restaurant={item} index={index}/>)}</div> : <p className="empty-inline">No matching restaurants are available right now.</p>}</section>;
  return <div className="discover-page"><section className="hero"><div className="hero-copy"><div className="eyebrow">A LITTLE MAGIC FOR YOUR NEXT MEAL</div><h1>Good food.<br/><em>Great mood.</em><br/>One Genie.</h1><p>Tell Genie what you’re craving. We’ll find the perfect meal.</p><div className="hero-prompt"><Search size={19}/><input value={prompt} onChange={event => setPrompt(event.target.value)} onKeyDown={event => { if (event.key === "Enter") ask(prompt); }} aria-label="Describe what you are craving" placeholder="What are you in the mood for?"/><button className="voice-small" aria-label="Open voice ordering" onClick={() => router.push("/genie?voice=1")}><Mic2 size={18}/></button><button className="prompt-send" aria-label="Ask Genie" onClick={() => ask(prompt)}><ArrowUpRight size={19}/></button></div><div className="prompt-suggestions">{prompts.map(value => <button key={value} onClick={() => ask(value)}>{value}</button>)}</div></div><div className="hero-art" aria-label="Freshly served Indian meal"><Image src="https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=1200&q=85" alt="" fill priority unoptimized sizes="(max-width: 620px) 100vw, 50vw" className="hero-art-image"/><div className="hero-art-caption"><span>YOUR TABLE</span><strong>IS WAITING</strong></div></div></section>
    <section className="category-section"><div className="section-heading"><div><div className="eyebrow">FROM YOUR LIVE MENU</div><h2>What sounds <em>good?</em></h2></div><Link href="/restaurants" className="text-link">All restaurants <ArrowUpRight size={15}/></Link></div>{cuisineQuery.isError ? <div className="page-error" role="alert">Could not load cuisine categories. <button className="text-link" onClick={() => void cuisineQuery.refetch()}>Try again</button></div> : cuisineQuery.isPending ? <div className="loading-page"><Spinner/> Loading live cuisines</div> : cuisines.length ? <div className="category-grid">{cuisines.map(cuisine => <Link key={cuisine} href={`/search?q=${encodeURIComponent(cuisine)}`} className="category-card"><UtensilsCrossed size={22}/><strong>{cuisine}</strong><ArrowUpRight size={14}/></Link>)}</div> : !data.isPending ? <p className="empty-inline">Cuisine categories will appear when restaurants are available.</p> : null}</section>
    {section("POPULAR NEAR YOU", "Popular picks.", feeds?.popular, "/restaurants")}
    {section("QUICKER DELIVERIES", "Fastest delivery.", feeds?.fastest, "/search?sort=fastest")}
    {section("EASY ON YOUR BUDGET", "Budget-friendly.", feeds?.budget, "/search?sort=price")}
    {section("VEGETARIAN PICKS", "Veg favourites.", feeds?.vegetarian, "/search?vegOnly=true")}
    {data.isError && <div className="page-error" role="alert">{data.error.message} <button className="text-link" onClick={() => void data.refetch()}>Try again</button></div>}
    <section className="genie-banner"><div className="eyebrow">NOT SURE? THAT’S WHAT GENIE IS FOR.</div><h2>A little craving<br/><em>goes a long way.</em></h2><p>Tell Genie the mood, your budget and what to avoid.</p><Link href="/genie" className="button button-dark">Meet your Genie <ArrowUpRight size={16}/></Link></section>
  </div>;
}
