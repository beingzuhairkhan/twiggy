"use client";
import Link from "next/link";
import Image from "next/image";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowUpRight, BadgeCheck, Bike, Clock3, MapPin, Star, Utensils } from "lucide-react";
import { api, money, type Dish, type Restaurant } from "@/lib/api";
import { FavoriteButton } from "@/components/favorite-button";

type MenuPreview = { restaurant: Restaurant; dishes: Dish[]; total: number; page: number; limit: number };
const cuisinePhotos: Record<string, string[]> = {
  seafood: ["photo-1559737558-2f5a35f4523b", "photo-1510130387422-82bed34b37e3"],
  dessert: ["photo-1488477181946-6428a0291777", "photo-1563805042-7684c019e1cb"],
  cafe: ["photo-1495474472287-4d71bcdd2085", "photo-1501339847302-ac426a4a7cbb"],
  pizza: ["photo-1513104890138-7c749659a591", "photo-1579751626657-72bc17010498"],
  indian: ["photo-1546833999-b9f581a1996d", "photo-1565557623262-b51c2513a641", "photo-1546069901-ba9599a7e63c"],
  default: ["photo-1546069901-ba9599a7e63c", "photo-1512621776951-a57141f2eefd", "photo-1555939594-58d7cb561ad1"],
};

export function restaurantCoverFor(restaurant: Restaurant, index = 0) {
  const cuisine = restaurant.cuisine.toLowerCase();
  const key = cuisine.includes("seafood") || cuisine.includes("fish") ? "seafood"
    : cuisine.includes("dessert") || cuisine.includes("bakery") ? "dessert"
      : cuisine.includes("cafe") || cuisine.includes("coffee") ? "cafe"
        : cuisine.includes("pizza") || cuisine.includes("italian") ? "pizza"
          : cuisine.includes("indian") || cuisine.includes("biryani") || cuisine.includes("mughlai") ? "indian" : "default";
  const photos = cuisinePhotos[key];
  const seed = [...(restaurant.id || restaurant._id || restaurant.name)].reduce((value, char) => value + char.charCodeAt(0), index);
  return `https://images.unsplash.com/${photos[seed % photos.length]}?auto=format&fit=crop&w=900&q=80`;
}

export function RestaurantCard({ restaurant, index = 0, groupToken, discoverHome = false }: { restaurant: Restaurant; index?: number; groupToken?: string; discoverHome?: boolean }) {
  const id = restaurant.id || restaurant._id || "";
  const client = useQueryClient();
  const reduce = useReducedMotion();
  const [cover, setCover] = useState(() => restaurantCoverFor(restaurant, index));
  const etaMinutes = restaurant.eta?.totalMinutes ?? restaurant.averagePreparationTime;
  const isEstimatedEta = restaurant.eta?.isEstimate ?? true;
  const etaLabel = `${isEstimatedEta ? "~" : ""}${etaMinutes} min ETA`;
  const prefetch = () => {
    void client.prefetchQuery({
      queryKey: ["menu", id, 1, "", ""],
      queryFn: ({ signal }) => api<MenuPreview>(`/api/restaurants/${encodeURIComponent(id)}/menu?page=1&limit=30`, { signal }),
      staleTime: 30_000,
    });
  };
  const href = groupToken ? `/restaurants/${id}?group=${encodeURIComponent(groupToken)}` : `/restaurants/${id}`;
  return <motion.article className={`restaurant-card ${discoverHome ? "discover-home-card" : ""}`} initial={reduce ? false : { opacity: 0, y: 14 }} animate={reduce ? undefined : { opacity: 1, y: 0 }} transition={{ duration: 0.24, delay: Math.min(index % 4, 3) * 0.035 }} whileHover={reduce ? undefined : { y: -3}}>
    <FavoriteButton kind="restaurant" id={id} discoverStyle={discoverHome}/>
    <Link href={href} aria-label={`View ${restaurant.name}`} onMouseEnter={prefetch} onFocus={prefetch}>
      <div className="restaurant-cover">
        <Image src={cover} alt="" fill sizes="(max-width: 620px) 92vw, (max-width: 1024px) 45vw, 30vw" unoptimized className="restaurant-cover-image" onError={() => setCover("/restaurant-fallback.svg")}/>
        {discoverHome && <span className="discover-card-rating"><Star size={13} fill="currentColor"/> {restaurant.rating.toFixed(1)}</span>}
        <span className="cover-tag">{discoverHome && <Utensils size={12}/>} {restaurant.cuisine}</span>
        {!restaurant.isOpen && <span className="closed-overlay">Opens soon</span>}
        <span className="cover-offer">{discoverHome && <Clock3 size={13}/>} {etaLabel}</span>
      </div>
      <div className="restaurant-info">
        <div className="restaurant-head"><h3>{restaurant.name}</h3>{!discoverHome && <span className="rating">★ {restaurant.rating.toFixed(1)}</span>}</div>
        <p className={discoverHome ? "restaurant-location discover-city-chip" : "restaurant-location"}>{discoverHome && <MapPin size={12}/>} {restaurant.city || "City not listed"}</p>
        <div className="restaurant-price-row"><span>{discoverHome && <BadgeCheck size={13}/>} {restaurant.minimumOrderAmount ? `Min. ${money(restaurant.minimumOrderAmount)}` : "No minimum"}</span><span>{discoverHome && <Bike size={13}/>} {restaurant.deliveryFee ? `Delivery ${money(restaurant.deliveryFee)}` : "Free delivery"}</span></div>
        <div className="restaurant-meta">{discoverHome && restaurant.hasVegOptions !== undefined && <span className="discover-veg-indicator" title={restaurant.hasVegOptions ? "Vegetarian options" : "Non-vegetarian menu"} aria-label={restaurant.hasVegOptions ? "Vegetarian options" : "Non-vegetarian menu"}><i className={restaurant.hasVegOptions ? "veg-dot" : "nonveg-dot"}/></span>}<span><i className={`meta-dot ${restaurant.isOpen ? "is-open" : "is-closed"}`}/>{discoverHome && <BadgeCheck size={13}/>} {restaurant.isOpen ? "Open now" : "Closed"}</span>{!discoverHome && <span>{etaLabel}</span>}<ArrowUpRight size={15} aria-hidden="true"/></div>
      </div>
    </Link>
  </motion.article>;
}
