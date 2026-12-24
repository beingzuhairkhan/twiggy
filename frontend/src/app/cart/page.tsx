"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowUpRight, UtensilsCrossed } from "lucide-react";
import { toast } from "sonner";
import { api, money, type Cart, type Restaurant } from "@/lib/api";
import { PageTitle, Spinner } from "@/components/shell";
import { CART_QUERY_KEY } from "@/hooks/use-cart";
import { updateDishQuantityOptimistically, writeCart } from "@/lib/cart-cache";

type GroupCart = { groupId?: string; token?: string };

export default function CartPage() {
  const router = useRouter();
  const client = useQueryClient(); const reduce = useReducedMotion();
  const cartQuery = useQuery({ queryKey: CART_QUERY_KEY, queryFn: () => api<Cart>("/api/cart"), staleTime: 5_000 });
  const cart = cartQuery.data;
  const restaurantQuery = useQuery({ queryKey: ["restaurant", cart?.restaurantId], queryFn: () => api<Restaurant>(`/api/restaurants/${encodeURIComponent(cart!.restaurantId!)}`), enabled: Boolean(cart?.restaurantId) });
  const update = useMutation({
    mutationFn: ({ id, quantity }: { id: string; quantity: number }) => api<Cart>(`/api/cart/items/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ quantity, expectedVersion: cart?.version }) }),
    onMutate: async ({ id, quantity }) => {
      await client.cancelQueries({ queryKey: CART_QUERY_KEY });
      const previous = client.getQueryData<Cart>(CART_QUERY_KEY) ?? null;
      writeCart(client, updateDishQuantityOptimistically(previous, id, quantity));
      return { previous };
    },
    onSuccess: data => writeCart(client, data),
    onError: (error, _variables, context) => { writeCart(client, context?.previous ?? null); toast.error(error instanceof Error ? error.message : "Could not update your cart."); },
  });
  const clear = useMutation({
    mutationFn: () => api<Cart>("/api/cart", { method: "DELETE" }),
    onMutate: async () => {
      await client.cancelQueries({ queryKey: CART_QUERY_KEY });
      const previous = client.getQueryData<Cart>(CART_QUERY_KEY) ?? null;
      writeCart(client, null);
      return { previous };
    },
    onSuccess: data => writeCart(client, data),
    onError: (_error, _variables, context) => { writeCart(client, context?.previous ?? null); toast.error("Could not clear your cart."); },
  });
  const share = useMutation({
    mutationFn: () => api<GroupCart>("/api/group", {
      method: "POST",
      body: JSON.stringify({ restaurantId: cart?.restaurantId }),
    }),
    onSuccess: async group => {
      const groupId = group.groupId ?? group.token ?? "";
      const link = `${window.location.origin}/group/${encodeURIComponent(groupId)}`;
      const text = `Join our ${restaurant?.name ?? "Twiggy"} group order: ${link}`;
      await navigator.clipboard.writeText(link);
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
      toast.success("Group link copied and WhatsApp share opened.");
      router.push(`/group/${encodeURIComponent(groupId)}`);
    },
    onError: error => toast.error(error instanceof Error ? error.message : "Could not create a group link."),
  });
  const restaurant = restaurantQuery.data;
  if (cartQuery.isPending) return <div className="loading-page"><Spinner/> Loading your cart</div>;
  if (cartQuery.isError) return <div className="inner-page"><div className="page-error" role="alert">{cartQuery.error.message} <button className="text-link" onClick={() => void cartQuery.refetch()}>Try again</button></div></div>;
  return <div className="inner-page"><PageTitle eyebrow="YOUR ORDER, YOUR WAY" title="Your cart." subtitle={restaurant?.name ? `A few good things from ${restaurant.name}.` : "A little something for later?"} action={cart?.items.length ? <div className="cart-page-actions"><button className="quiet-button" disabled={share.isPending} onClick={() => share.mutate()}>{share.isPending ? "Creating link…" : "Share group link"}</button><button className="quiet-button" disabled={clear.isPending} onClick={() => clear.mutate()}>Clear cart</button></div> : undefined}/>
    {!cart?.items.length ? <div className="empty-state"><div className="empty-art"><UtensilsCrossed size={34}/></div><h2>Your next favourite is out there.</h2><p>Find a restaurant and add a little something good.</p><Link href="/restaurants" className="button button-coral">Explore restaurants <ArrowUpRight size={16}/></Link></div> : <div className="cart-layout"><section className="cart-items-panel"><div className="cart-panel-heading"><div><span className="eyebrow">FROM {restaurant?.name?.toUpperCase() ?? "YOUR RESTAURANT"}</span><h2>The good stuff <span>({cart.items.length})</span></h2></div><span className="cart-open"><i/> {restaurant?.isOpen === false ? "Currently closed" : "Taking orders"}</span></div>
      {cart.items.map(item => <motion.div layout key={item.dishId} className="cart-item" initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}><div className="dish-thumb-placeholder" aria-hidden="true"><UtensilsCrossed size={22}/></div><div className="dish-details"><div className="veg-indicator"><span className={item.isVeg ? "veg" : "nonveg"}/>{item.isVeg ? "VEG" : "NON-VEG"}</div><strong>{item.name}</strong><span>{item.allergens?.length ? `Contains: ${item.allergens.join(", ")}` : "Allergen information was not supplied."}</span>{item.selectedCustomizations && Object.keys(item.selectedCustomizations).length > 0 && <span>Customizations: {Object.entries(item.selectedCustomizations).map(([key, value]) => `${key}: ${value}`).join(", ")}</span>}<b>{money(item.unitPriceSnapshot)}</b></div><div className="qty-control"><button disabled={update.isPending} onClick={() => update.mutate({ id: item.dishId, quantity: item.quantity - 1 })} aria-label={`Remove one ${item.name}`}>−</button><b>{item.quantity}</b><button disabled={update.isPending || item.quantity >= 10} onClick={() => update.mutate({ id: item.dishId, quantity: item.quantity + 1 })} aria-label={`Add one ${item.name}`}>+</button></div></motion.div>)}
      <Link href={restaurant ? `/restaurants/${restaurant._id || restaurant.id}` : "/restaurants"} className="add-more">＋ Add something else</Link><div className="cart-safe-note">Prices and dietary safety are confirmed by the restaurant when you preview your order.</div></section>
      <aside className="bill-card"><div className="eyebrow">THE BILL, BEFORE THE THRILL</div><h3>Price breakdown</h3><div className="bill-lines"><div><span>Item total</span><b>{money(cart.subtotal)}</b></div><div><span>Delivery fee</span><b>{money(cart.deliveryFee)}</b></div><div><span>Taxes & charges</span><b>{money(cart.tax)}</b></div></div><div className="bill-total"><span>To pay</span><strong>{money(cart.total)}</strong></div><Link href="/checkout" className="button button-coral checkout-link">Review order <ArrowUpRight size={16}/></Link><div className="checkout-security">You’ll review everything before placing.</div></aside></div>}
  </div>;
}
