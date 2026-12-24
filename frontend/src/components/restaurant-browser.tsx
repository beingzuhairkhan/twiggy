"use client";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { prioritizeRestaurantsByCity, restaurantService } from "@/services/restaurant.service";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { RestaurantCard } from "@/components/restaurant-card";
import { PageTitle } from "@/components/shell";
import { api, session, type User } from "@/lib/api";

const PAGE_SIZE = 24;
export function RestaurantBrowser() {
  const search = useSearchParams();
  const groupToken = search.get("group") ?? undefined;
  const [query, setQuery] = useState(search.get("q") || "");
  const [city, setCity] = useState("");
  const [cuisine, setCuisine] = useState("");
  const [vegOnly, setVegOnly] = useState(search.get("vegOnly") === "true");
  const [jainFriendly, setJainFriendly] = useState(false);
  const [openOnly, setOpenOnly] = useState(false);
  const [minRating, setMinRating] = useState(0);
  const [maxPrice, setMaxPrice] = useState(0);
  const [maxSpice, setMaxSpice] = useState(0);
  const [maxEta, setMaxEta] = useState(0);
  const [sort, setSort] = useState(search.get("sort") === "fastest" ? "fastest" : search.get("sort") === "price" ? "price" : "rating");
  const [page, setPage] = useState(1);
  const q = useDebouncedValue(query.trim(), 300);
  const debouncedCity = useDebouncedValue(city.trim(), 300);
  const debouncedCuisine = useDebouncedValue(cuisine.trim(), 300);
  const params = useMemo(() => {
    const p = new URLSearchParams({ limit: "50", sortBy: sort === "fastest" ? "eta" : sort === "price" ? "deliveryFee" : "rating" });
    if (q) p.set("q", q); if (debouncedCity) p.set("city", debouncedCity); if (debouncedCuisine) p.set("cuisine", debouncedCuisine);
    if (vegOnly) p.set("vegOnly", "true"); if (jainFriendly) p.set("jainFriendly", "true"); if (openOnly) p.set("openOnly", "true");
    if (minRating) p.set("minRating", String(minRating)); if (maxPrice) p.set("maxPrice", String(maxPrice * 100));
    if (maxSpice) p.set("maxSpiceLevel", String(maxSpice)); if (maxEta) p.set("maxEtaMinutes", String(maxEta));
    return p;
  }, [sort, q, debouncedCity, debouncedCuisine, vegOnly, jainFriendly, openOnly, minRating, maxPrice, maxSpice, maxEta]);
  const result = useQuery({ queryKey: ["restaurants", params.toString()], queryFn: ({ signal }) => restaurantService.searchAll(params, signal), placeholderData: old => old });
  const profile = useQuery({ queryKey: ["profile"], queryFn: () => api<User>("/api/users/profile"), enabled: Boolean(session.access), staleTime: 60_000 });
  const items = result.data?.items ?? [];
  const total = result.data?.total ?? 0;
  const preferredCity = debouncedCity || profile.data?.city?.trim() || "";
  const prioritizedItems = useMemo(() => prioritizeRestaurantsByCity(items, preferredCity), [items, preferredCity]);
  const visibleItems = prioritizedItems.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const clear = () => { setQuery(""); setCity(""); setCuisine(""); setVegOnly(false); setJainFriendly(false); setOpenOnly(false); setMinRating(0); setMaxPrice(0); setMaxSpice(0); setMaxEta(0); setPage(1); };
  const activeFilters: { label: string; clear: () => void }[] = [
    ...(query.trim() ? [{ label: `Search: ${query.trim()}`, clear: () => setQuery("") }] : []),
    ...(city.trim() ? [{ label: `City: ${city.trim()}`, clear: () => setCity("") }] : []),
    ...(cuisine.trim() ? [{ label: `Cuisine: ${cuisine.trim()}`, clear: () => setCuisine("") }] : []),
    ...(vegOnly ? [{ label: "Vegetarian", clear: () => setVegOnly(false) }] : []),
    ...(jainFriendly ? [{ label: "Jain-friendly", clear: () => setJainFriendly(false) }] : []),
    ...(openOnly ? [{ label: "Open now", clear: () => setOpenOnly(false) }] : []),
    ...(minRating ? [{ label: `${minRating}+ rating`, clear: () => setMinRating(0) }] : []),
    ...(maxPrice ? [{ label: `Under ₹${maxPrice}`, clear: () => setMaxPrice(0) }] : []),
    ...(maxEta ? [{ label: `Up to ${maxEta} min`, clear: () => setMaxEta(0) }] : []),
    ...(maxSpice ? [{ label: `Spice ${maxSpice} max`, clear: () => setMaxSpice(0) }] : []),
  ];
  return <div className="inner-page restaurant-browser-page">
    <PageTitle eyebrow="THE NEIGHBOURHOOD MENU" title="Restaurants." subtitle={`${total.toLocaleString("en-IN")} restaurants from the live menu.${preferredCity ? ` Showing ${preferredCity} first.` : ""}`}/>
    <div className="listing-search"><input aria-label="Search restaurants and dishes" placeholder="Search restaurants and dishes..." value={query} list="restaurant-search-suggestions" autoComplete="off" onChange={event => { setPage(1); setQuery(event.target.value); }}/><datalist id="restaurant-search-suggestions">{[...new Set(items.flatMap(item => [item.name, item.cuisine]))].map(value => <option key={value} value={value}/>)}</datalist><input aria-label="Filter by city" placeholder="Any city" value={city} onChange={event => { setPage(1); setCity(event.target.value); }}/></div>
    <div className="filter-row"><input className="filter-chip" aria-label="Cuisine" placeholder="Cuisine" value={cuisine} onChange={event => { setPage(1); setCuisine(event.target.value); }}/>
      <button className={`filter-chip ${vegOnly ? "selected" : ""}`} aria-pressed={vegOnly} onClick={() => { setPage(1); setVegOnly(v => !v); }}>Vegetarian</button><button className={`filter-chip ${jainFriendly ? "selected" : ""}`} aria-pressed={jainFriendly} onClick={() => { setPage(1); setJainFriendly(v => !v); }}>Jain-friendly</button><button className={`filter-chip ${openOnly ? "selected" : ""}`} aria-pressed={openOnly} onClick={() => { setPage(1); setOpenOnly(v => !v); }}>Open now</button>
      <label className="filter-chip">Rating <select aria-label="Minimum rating" value={minRating} onChange={event => { setPage(1); setMinRating(Number(event.target.value)); }}><option value="0">Any</option><option value="3">3+</option><option value="4">4+</option><option value="4.5">4.5+</option></select></label>
      <label className="filter-chip">Max dish price <select aria-label="Maximum dish price" value={maxPrice} onChange={event => { setPage(1); setMaxPrice(Number(event.target.value)); }}><option value="0">Any</option><option value="50">₹50</option><option value="100">₹100</option><option value="150">₹150</option></select></label>
      <label className="filter-chip">ETA <select aria-label="Maximum ETA" value={maxEta} onChange={event => { setPage(1); setMaxEta(Number(event.target.value)); }}><option value="0">Any</option><option value="30">30 min</option><option value="45">45 min</option><option value="60">60 min</option></select></label>
      <label className="filter-chip">Max spice <select aria-label="Maximum spice" value={maxSpice} onChange={event => { setPage(1); setMaxSpice(Number(event.target.value)); }}><option value="0">Any</option><option value="1">Mild</option><option value="2">Medium</option><option value="3">Hot</option></select></label>
      <select className="filter-chip sort-select" value={sort} onChange={event => { setPage(1); setSort(event.target.value); }} aria-label="Sort restaurants"><option value="rating">Top rated</option><option value="fastest">Fastest delivery</option><option value="price">Lowest delivery fee</option></select>
    </div>
    {activeFilters.length > 0 && <div className="active-filter-list" aria-label="Active filters">{activeFilters.map(filter => <button type="button" key={filter.label} className="active-filter-chip" onClick={() => { filter.clear(); setPage(1); }}>{filter.label} <span aria-hidden="true">×</span></button>)}<button type="button" className="active-filter-clear" onClick={clear}>Clear all</button></div>}
    {result.isError && <div className="page-error" role="alert">{result.error instanceof Error ? result.error.message : "Could not load restaurants."} <button className="text-link" onClick={() => void result.refetch()}>Try again</button></div>}
    {result.isPending ? <div className="restaurant-grid restaurant-loading" role="status" aria-label="Loading restaurants">{Array.from({ length: 6 }, (_, index) => <div className="restaurant-skeleton" key={index}><div/><span/><i/><i/></div>)}</div> : prioritizedItems.length ? <><div className="restaurant-grid">{visibleItems.map((restaurant, index) => <RestaurantCard key={restaurant.id} restaurant={restaurant} index={(page - 1) * PAGE_SIZE + index} groupToken={groupToken}/>)}</div><div className="pagination" aria-label="Restaurant pages"><button className="quiet-button" disabled={page <= 1} onClick={() => setPage(v => v - 1)}>Previous</button><span>Page {page} of {Math.max(1, Math.ceil(total / PAGE_SIZE))}</span><button className="quiet-button" disabled={page * PAGE_SIZE >= total} onClick={() => setPage(v => v + 1)}>Next</button></div></> : <div className="empty-state"><h2>No restaurants match those filters.</h2><p>Try a different search or clear a filter.</p><button className="button button-dark" onClick={clear}>Clear filters</button></div>}
  </div>;
}
