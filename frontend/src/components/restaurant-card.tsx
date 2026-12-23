"use client";
import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowUpRight } from "lucide-react";
import { money, type Restaurant } from "@/lib/api";
import { FavoriteButton } from "@/components/favorite-button";

const photos = ["photo-1517248135467-4c7edcad34c4", "photo-1555939594-58d7cb561ad1", "photo-1513104890138-7c749659a591", "photo-1569718212165-3a8278d5f624", "photo-1547592180-85f173990554"];
export function RestaurantCard({ restaurant, index = 0 }: { restaurant: Restaurant; index?: number }) {
  const id = restaurant.id || restaurant._id || "";
  const reduce = useReducedMotion();
  const photo = photos[index % photos.length];
  const etaMinutes = restaurant.eta?.totalMinutes ?? restaurant.averagePreparationTime;
  const isEstimatedEta = restaurant.eta?.isEstimate ?? true;
  const etaLabel = `${isEstimatedEta ? "~" : ""}${etaMinutes} min ETA`;
  return <motion.article className="restaurant-card" initial={reduce ? false : { opacity: 0, y: 14 }} animate={reduce ? undefined : { opacity: 1, y: 0 }} transition={{ duration: 0.24, delay: Math.min(index % 4, 3) * 0.035 }} whileHover={reduce ? undefined : { y: -3 }}><FavoriteButton kind="restaurant" id={id}/><Link href={`/restaurants/${id}`} aria-label={`View ${restaurant.name}`}><div className="restaurant-cover" style={{ backgroundImage: `linear-gradient(0deg, #211d19a8, #211d1908 65%), url(https://images.unsplash.com/${photo}?auto=format&fit=crop&w=900&q=80)` }}><span className="cover-tag">{restaurant.cuisine}</span>{!restaurant.isOpen && <span className="closed-overlay">Opens soon</span>}<span className="cover-offer">{etaLabel}</span></div><div className="restaurant-info"><div className="restaurant-head"><h3>{restaurant.name}</h3><span className="rating">★ {restaurant.rating.toFixed(1)}</span></div><p>{restaurant.cuisine} · {restaurant.city}</p><div className="restaurant-meta"><span><i className="meta-dot"/> {restaurant.isOpen ? "Open now" : "Closed"}</span><span>{restaurant.deliveryFee ? `Delivery ${money(restaurant.deliveryFee)}` : "Free delivery"}</span><ArrowUpRight size={16} aria-hidden="true"/></div></div></Link></motion.article>;
}
