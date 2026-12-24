"use client";

import Image from "next/image";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { toast } from "sonner";
import { ApiError, api, money, session, type Cart, type Dish, type Restaurant } from "@/lib/api";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { FavoriteButton } from "@/components/favorite-button";
import { PageTitle } from "@/components/shell";
import { addDishOptimistically, writeCart } from "@/lib/cart-cache";
import { CART_QUERY_KEY } from "@/hooks/use-cart";
import { restaurantCoverFor } from "@/components/restaurant-card";
import { updateDishQuantityOptimistically } from "@/lib/cart-cache";

type MenuResponse = { restaurant: Restaurant; dishes: Dish[]; total: number; page: number; limit: number };
type GroupCart = { groupId: string; currentUserId: string; items: { memberUserId: string; dishId: string; name: string; quantity: number; itemTotal: number }[] };
type AddVariables = { dish: Dish; count: number; customizations: Record<string, string> };
const PAGE_SIZE = 30;

export function RestaurantDetailView({ id, groupToken }: { id: string; groupToken?: string }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const cartQuery = useQuery({ queryKey: CART_QUERY_KEY, queryFn: ({ signal }) => api<Cart>("/api/cart", { signal }), enabled: Boolean(session.access), staleTime: 5_000 });
  const groupQuery = useQuery({
    queryKey: ["group-cart", groupToken],
    queryFn: ({ signal }) => api<GroupCart>(`/api/group/${encodeURIComponent(groupToken!)}`, { signal }),
    enabled: Boolean(groupToken),
    refetchInterval: 3000,
  });
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebouncedValue(query.trim(), 300);
  const [category, setCategory] = useState("");
  const [selected, setSelected] = useState<Dish | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [spice, setSpice] = useState("");
  const [instructions, setInstructions] = useState("");
  const [variantSelection, setVariantSelection] = useState<Record<string, string>>({});
  const dialog = useRef<HTMLDialogElement>(null);
  const menuQuery = useQuery({ queryKey: ["menu", id, page, category, debouncedQuery], queryFn: ({ signal }) => api<MenuResponse>(`/api/restaurants/${encodeURIComponent(id)}/menu?page=${page}&limit=${PAGE_SIZE}${category ? `&category=${encodeURIComponent(category)}` : ""}${debouncedQuery ? `&q=${encodeURIComponent(debouncedQuery)}` : ""}`, { signal }), staleTime: 30_000 });
  const categoriesQuery = useQuery({ queryKey: ["menu-categories", id], queryFn: ({ signal }) => api<string[]>(`/api/restaurants/${encodeURIComponent(id)}/menu/categories`, { signal }), staleTime: 60_000 });
  const restaurant = menuQuery.data?.restaurant ?? null;
  const dishes = Array.isArray(menuQuery.data?.dishes) ? menuQuery.data.dishes : [];
  const total = menuQuery.data?.total ?? 0;
  const menuCategories = Array.isArray(categoriesQuery.data) ? categoriesQuery.data : [];
  const loading = menuQuery.isPending;
  const error = menuQuery.error instanceof Error ? menuQuery.error.message : "";
  const dishGroups = useMemo(() => {
    const groups = new Map<string, { name: string; dishes: Dish[] }>();
    for (const dish of dishes) {
      const match = dish.name.match(/^(.*?)\s*\((regular|small|medium|large|jumbo|mini|combo|special|single|double|half|full|family|quarter)\)\s*$/i);
      const name = (match?.[1] || dish.name).trim();
      const key = name.toLowerCase();
      const group = groups.get(key) ?? { name, dishes: [] };
      group.dishes.push(dish);
      groups.set(key, group);
    }
    return [...groups.entries()].map(([key, group]) => ({ key, ...group }));
  }, [dishes]);
  useEffect(() => { if (selected) dialog.current?.showModal(); else if (dialog.current?.open) dialog.current.close(); }, [selected]);
  const quantityMutation = useMutation({
    mutationFn: async ({ dishId, quantity }: { dishId: string; quantity: number }) => {
      if (groupToken) {
        await api(`/api/group/${encodeURIComponent(groupToken)}/items/${encodeURIComponent(dishId)}`, { method: "DELETE" });
        if (quantity > 0) {
          return api<GroupCart>(`/api/group/${encodeURIComponent(groupToken)}/items`, { method: "POST", body: JSON.stringify({ dishId, quantity }) });
        }
        return api<GroupCart>(`/api/group/${encodeURIComponent(groupToken)}`, { signal: undefined });
      }
      return api<Cart>(`/api/cart/items/${encodeURIComponent(dishId)}`, { method: "PATCH", body: JSON.stringify({ quantity, expectedVersion: cartQuery.data?.version }) });
    },
    onMutate: async ({ dishId, quantity }) => {
      if (groupToken) return { previous: null };
      await queryClient.cancelQueries({ queryKey: CART_QUERY_KEY });
      const previous = queryClient.getQueryData<Cart>(CART_QUERY_KEY) ?? null;
      writeCart(queryClient, updateDishQuantityOptimistically(previous, dishId, quantity));
      return { previous };
    },
    onSuccess: data => {
      if (groupToken) queryClient.setQueryData(["group-cart", groupToken], data);
      else writeCart(queryClient, data as Cart);
    },
    onError: (cause, _variables, context) => {
      if (groupToken) void queryClient.invalidateQueries({ queryKey: ["group-cart", groupToken] });
      else writeCart(queryClient, context?.previous ?? null);
      toast.error(cause instanceof Error ? cause.message : "Could not update your cart.");
    },
  });
  const addMutation = useMutation<Cart | GroupCart, Error, AddVariables, { previous: Cart }>({
    mutationFn: ({ dish, count, customizations }) =>
      groupToken
        ? api<GroupCart>(`/api/group/${encodeURIComponent(groupToken)}/items`, { method: "POST", body: JSON.stringify({ dishId: dish._id, quantity: count }) })
        : api<Cart>("/api/cart/items", { method: "POST", body: JSON.stringify({ dishId: dish._id, quantity: count, customizations }) }),
    onMutate: async ({ dish, count }) => {
      await queryClient.cancelQueries({ queryKey: CART_QUERY_KEY });
      const previous = queryClient.getQueryData<Cart>(CART_QUERY_KEY) ?? null;
      if (!groupToken) {
        writeCart(queryClient, addDishOptimistically(previous, dish, count, restaurant?.id || restaurant?._id || id, restaurant?.deliveryFee ?? 0));
      }
      return { previous };
    },
    onSuccess: (data, variables) => {
      if (groupToken) queryClient.setQueryData(["group-cart", groupToken], data);
      else writeCart(queryClient, data as Cart);
      toast.success(`${variables.count} × ${variables.dish.name} added to your cart.`);
      setSelected(null);
    },
    onError: (cause, _variables, context) => {
      if (groupToken) void queryClient.invalidateQueries({ queryKey: ["group-cart", groupToken] });
      else writeCart(queryClient, context?.previous ?? null);
      if (cause instanceof ApiError && cause.status === 401) {
        session.clear();
        promptLogin();
        return;
      }
      toast.error(cause instanceof Error ? cause.message : "Could not add this dish.");
    },
  });
  const adding = addMutation.isPending;

  const cartItemCount = groupToken
    ? groupQuery.data?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0
    : cartQuery.data?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0;
  const openDish = (dish: Dish) => { setQuantity(1); setSpice(""); setInstructions(""); setSelected(dish); };
  const promptLogin = () => router.push(`/login?next=${encodeURIComponent(`/restaurants/${id}`)}`);
  const add = (dish: Dish, count = 1) => {
    if (!session.access) { promptLogin(); return; }
    addMutation.mutate({
      dish,
      count,
      customizations: { ...(spice ? { spice } : {}), ...(instructions.trim() ? { instructions: instructions.trim().slice(0, 160) } : {}) },
    });
  };

  if (loading && !restaurant) return <div className="inner-page restaurant-detail-page" role="status" aria-label="Loading restaurant"><div className="restaurant-detail-skeleton"><div/><span/><i/><i/></div><div className="restaurant-grid restaurant-loading">{Array.from({ length: 4 }, (_, index) => <div className="restaurant-skeleton" key={index}><div/><span/><i/><i/></div>)}</div></div>;
  if (!restaurant) return <div className="inner-page restaurant-detail-page"><PageTitle eyebrow="RESTAURANT" title="This menu is unavailable."/>{error && <div className="page-error">{error}</div>}<Link href="/restaurants" className="text-link">← Browse restaurants</Link></div>;
  return <div className="inner-page restaurant-detail-page">
    <div className="detail-hero">
      <Image src={restaurantCoverFor(restaurant)} alt="" fill sizes="100vw" unoptimized className="detail-hero-image" onError={event => { event.currentTarget.src = "/restaurant-fallback.svg"; }}/>
      <FavoriteButton kind="restaurant" id={id}/>
      <div>
        <div className="eyebrow">{(restaurant.cuisine ?? "Restaurant").toUpperCase()} · {(restaurant.city ?? "").toUpperCase()}</div>
        <h1>{restaurant.name}</h1>
        <p>{restaurant.description}</p>
        <div className="detail-facts"><span>★ {Number(restaurant.rating ?? 0).toFixed(1)}</span><span>{restaurant.eta?.totalMinutes ?? restaurant.averagePreparationTime} min</span><span>{restaurant.isOpen ? "Open now" : "Closed"}</span></div>
      </div>
    </div>
    {error && <div className="page-error" role="alert" style={{ marginTop: 12 }}>{error}</div>}
    <div className="detail-content">
      <section>
        <div className="menu-heading">
          <div><div className="eyebrow">MADE WITH A LITTLE EXTRA CARE</div><h2 className="menu-category">The menu <span>({total})</span></h2></div>
          <div className="menu-search-label"><Search size={16} aria-hidden="true"/><label className="sr-only" htmlFor="dish-search">Search all dishes</label><input id="dish-search" className="menu-search" placeholder="Search all dishes…" value={query} onChange={event => { setPage(1); setQuery(event.target.value); }}/>{query && <button type="button" aria-label="Clear dish search" onClick={() => { setPage(1); setQuery(""); }}><X size={15}/></button>}</div>
        </div>
        {menuCategories.length > 0 && <nav className="menu-categories" aria-label="Menu categories">
          <button className={!category ? "active" : ""} onClick={() => { setPage(1); setCategory(""); }}>All</button>
          {menuCategories.map(value => <button key={value} className={category === value ? "active" : ""} onClick={() => { setPage(1); setCategory(value); }}>{value}</button>)}
        </nav>}
        {loading ? <div className="dish-list dish-loading" role="status" aria-label="Loading dishes">{Array.from({ length: 6 }, (_, index) => <div className="dish-skeleton" key={index}><span/><div><i/><i/></div></div>)}</div> : dishGroups.length ? <div className="dish-list">
          {dishGroups.map((group, index) => {
            const dish = group.dishes.find(variant => variant._id === variantSelection[group.key]) ?? group.dishes[0];
            const allergens = Array.isArray(dish.allergens) ? dish.allergens : [];
            const cartQuantity = groupToken
              ? groupQuery.data?.items.find(item => item.dishId === dish._id && item.memberUserId === groupQuery.data.currentUserId)?.quantity ?? 0
              : cartQuery.data?.items.find(item => item.dishId === dish._id)?.quantity ?? 0;
            const variantName = (variant: Dish) => variant.name.match(/\((regular|small|medium|large|jumbo|mini|combo|special|single|double|half|full|family|quarter)\)\s*$/i)?.[1] ?? "Standard";
            return <article className="dish-card" key={group.key}>
              <FavoriteButton kind="dish" id={dish._id}/>
              <div className={`dish-card-visual dish-thumb-${index % 4}`}>
                <Image src={dish.imageUrl || `https://images.unsplash.com/${["photo-1547592180-85f173990554", "photo-1512621776951-a57141f2eefd", "photo-1569718212165-3a8278d5f624", "photo-1555939594-58d7cb561ad1"][index % 4]}?auto=format&fit=crop&w=240&q=75`} alt="" width={88} height={88} unoptimized/>
              </div>
              <div className="dish-card-body">
                <div className="veg-indicator"><span className={dish.isVeg ? "veg" : "nonveg"}/>{dish.isVeg ? "VEG" : "NON-VEG"}{dish.isJainFriendly && <span className="jain-tag">JAIN FRIENDLY</span>}</div>
                <button className="dish-title-button" onClick={() => openDish(dish)}>{group.name}</button>
                {group.dishes.length > 1 && <label className="dish-variant-select">Choose size / variant<select value={dish._id} onChange={event => setVariantSelection(current => ({ ...current, [group.key]: event.target.value }))}>{group.dishes.map(variant => <option key={variant._id} value={variant._id}>{variantName(variant)} · {money(variant.price)}</option>)}</select></label>}
                <p>{dish.description || "A freshly prepared favourite."}</p>
                <p className="dish-allergens">{allergens.length ? `Contains: ${allergens.join(", ")}` : "Allergen information was not supplied."} · Spice {dish.spiceLevel}/3</p>
                <div className="dish-card-foot"><b>{money(dish.price)}</b><button className="text-link" onClick={() => openDish(dish)}>Details</button>{cartQuantity ? <div className="qty-control menu-qty-control"><button disabled={quantityMutation.isPending} onClick={() => quantityMutation.mutate({ dishId: dish._id, quantity: cartQuantity - 1 })} aria-label={`Remove one ${group.name}`}>−</button><b>{cartQuantity}</b><button disabled={quantityMutation.isPending || cartQuantity >= 10} onClick={() => add(dish)} aria-label={`Add one ${group.name}`}>+</button></div> : <button className="add-dish" disabled={!dish.isAvailable || adding} onClick={() => add(dish)}>{!dish.isAvailable ? "Unavailable" : "＋ Add"}</button>}</div>
              </div>
            </article>;
          })}
        </div> : <div className="empty-state"><h2>No dishes match.</h2><p>Try a different search or menu category.</p><button className="button button-dark" onClick={() => { setQuery(""); setCategory(""); setPage(1); }}>Clear menu filters</button></div>}
        {!loading && total > PAGE_SIZE && <div className="pagination"><button className="quiet-button" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button><span>Page {page} of {Math.ceil(total / PAGE_SIZE)}</span><button className="quiet-button" disabled={page * PAGE_SIZE >= total} onClick={() => setPage(value => value + 1)}>Next</button></div>}
      </section>
      <aside className="detail-sidebar-card"><div className="eyebrow">A FEW GOOD DETAILS</div><h3>{restaurant.isOpen ? "Open and cooking." : "Closed for now."}</h3><p>{restaurant.address || restaurant.city}</p><div className="status-row"><span>Delivery estimate</span><b>{restaurant.eta?.totalMinutes ?? restaurant.averagePreparationTime} min</b></div><div className="status-row"><span>Delivery fee</span><b>{money(restaurant.deliveryFee)}</b></div><Link href="/cart" className="button button-coral" style={{ width: "100%", marginTop: 13 }}>View your cart ↗</Link></aside>
    </div>
    {cartItemCount > 0 && !groupToken && <div className="sticky-menu-cart" role="status"><span><strong>{cartItemCount} item{cartItemCount === 1 ? "" : "s"}</strong><small>Cart total · {money(cartQuery.data?.total ?? 0)}</small></span><Link href="/cart" className="button button-coral">View cart ↗</Link></div>}
    <dialog ref={dialog} className="dish-dialog" aria-labelledby="dish-dialog-title" onClose={() => setSelected(null)}>
      <button className="dialog-close" aria-label="Close dish details" onClick={() => setSelected(null)}>×</button>
      {selected && <>
        <div className="dish-dialog-image"><Image src={selected.imageUrl || "https://images.unsplash.com/photo-1547592180-85f173990554?auto=format&fit=crop&w=900&q=80"} alt="" width={520} height={240} unoptimized/></div>
        <div className="eyebrow">{selected.isVeg ? "VEGETARIAN" : "NON-VEGETARIAN"}{selected.isJainFriendly ? " · JAIN FRIENDLY" : ""}</div>
        <h2 id="dish-dialog-title">{selected.name}</h2><p>{selected.description || "A freshly prepared favourite."}</p>
        <div className="dish-dialog-facts"><span>Spice level <b>{selected.spiceLevel}/3</b></span><span>Rating <b>{Number(selected.rating ?? 0).toFixed(1)} / 5</b></span><span>Price <b>{money(selected.price)}</b></span></div>
        <div className="dish-dialog-allergens"><strong>Allergen information</strong><p>{selected.allergens?.length ? `Contains: ${selected.allergens.join(", ")}` : "No allergens are listed. Check with the restaurant if you have an allergy."}</p></div>
        <label className="dish-customization">Spice preference for this dish<select value={spice} onChange={event => setSpice(event.target.value)}><option value="">Restaurant recipe</option><option value="mild">Mild</option><option value="medium">Medium</option><option value="hot">Hot</option></select></label>
        <label className="dish-customization">Special instructions (optional)<input value={instructions} maxLength={160} onChange={event => setInstructions(event.target.value)} placeholder="For example, pack chutney separately"/></label>
        <div className="dialog-actions"><div className="qty-control"><button aria-label="Decrease quantity" disabled={quantity <= 1} onClick={() => setQuantity(value => Math.max(1, value - 1))}>−</button><b>{quantity}</b><button aria-label="Increase quantity" disabled={quantity >= 10} onClick={() => setQuantity(value => Math.min(10, value + 1))}>+</button></div><button className="button button-coral" disabled={!selected.isAvailable || adding} onClick={() => void add(selected, quantity)}>{adding ? "Adding…" : `Add ${quantity} · ${money(selected.price * quantity)}`}</button></div>
      </>}
    </dialog>
  </div>;
}

export default function RestaurantDetail() {
  const { id } = useParams<{ id: string }>();
  return <RestaurantDetailView id={id}/>;
}
