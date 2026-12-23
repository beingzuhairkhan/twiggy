"use client";

import Image from "next/image";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, money, type Cart, type Dish, type Restaurant } from "@/lib/api";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { FavoriteButton } from "@/components/favorite-button";
import { PageTitle, Spinner } from "@/components/shell";

type MenuResponse = { restaurant: Restaurant; dishes: Dish[]; total: number; page: number; limit: number };
const PAGE_SIZE = 30;

export default function RestaurantDetail() {
  const queryClient = useQueryClient();
  const { id } = useParams<{ id: string }>();
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query.trim(), 250);
  const [category, setCategory] = useState("");
  const [selected, setSelected] = useState<Dish | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [spice, setSpice] = useState("");
  const [instructions, setInstructions] = useState("");
  const [adding, setAdding] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const menuQuery = useQuery({ queryKey: ["menu", id, page, category], queryFn: ({ signal }) => api<MenuResponse>(`/api/restaurants/${encodeURIComponent(id)}/menu?page=${page}&limit=${PAGE_SIZE}${category ? `&category=${encodeURIComponent(category)}` : ""}`, { signal }), staleTime: 30_000 });
  const categoriesQuery = useQuery({ queryKey: ["menu-categories", id], queryFn: ({ signal }) => api<string[]>(`/api/restaurants/${encodeURIComponent(id)}/menu/categories`, { signal }), staleTime: 60_000 });
  const restaurant = menuQuery.data?.restaurant ?? null;
  const dishes = menuQuery.data?.dishes ?? [];
  const total = menuQuery.data?.total ?? 0;
  const menuCategories = categoriesQuery.data ?? [];
  const loading = menuQuery.isPending;
  const error = menuQuery.error instanceof Error ? menuQuery.error.message : "";
  useEffect(() => { if (selected) dialog.current?.showModal(); else if (dialog.current?.open) dialog.current.close(); }, [selected]);

  const filtered = dishes.filter(dish => `${dish.name} ${dish.category ?? ""}`.toLowerCase().includes(debouncedQuery.toLowerCase()));
  const openDish = (dish: Dish) => { setQuantity(1); setSpice(""); setInstructions(""); setSelected(dish); };
  const add = async (dish: Dish, count = 1) => {
    setAdding(true);
    try {
      await api<Cart>("/api/cart/items", { method: "POST", body: JSON.stringify({ dishId: dish._id, quantity: count, customizations: { ...(spice ? { spice } : {}), ...(instructions.trim() ? { instructions: instructions.trim().slice(0, 160) } : {}) } }) });
      await queryClient.invalidateQueries({ queryKey: ["cart"] });
      window.dispatchEvent(new Event("twiggy:cart"));
      toast.success(`${count} × ${dish.name} added to your cart.`);
      setSelected(null);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not add this dish.");
    }
    finally { setAdding(false); }
  };

  if (loading && !restaurant) return <div className="loading-page"><Spinner/> Loading the menu</div>;
  if (!restaurant) return <div className="inner-page"><PageTitle eyebrow="RESTAURANT" title="This menu is unavailable."/>{error && <div className="page-error">{error}</div>}<Link href="/restaurants" className="text-link">← Browse restaurants</Link></div>;
}
