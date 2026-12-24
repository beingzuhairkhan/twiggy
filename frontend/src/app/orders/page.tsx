"use client";
import Image from "next/image";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, moneyFixed, type Cart, type Dish, type Restaurant } from "@/lib/api";
import { addDishOptimistically, writeCart } from "@/lib/cart-cache";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { PageTitle, Spinner } from "@/components/shell";

type OrderItem = { dishId: string; name: string; quantity: number; unitPriceSnapshot: number; isVeg: boolean; allergens: string[]; spiceLevel: number };
type Order = { _id: string; restaurantId: string; orderNumber: string; status: string; total: number; createdAt: string; items: OrderItem[] };
type OrderPage = { items: Order[]; total: number; page: number; limit: number };
const PAGE_SIZE = 20;

export default function Orders() {
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [reordering, setReordering] = useState("");
  const [reorderNote, setReorderNote] = useState("");
  const debouncedQuery = useDebouncedValue(query.trim(), 300);
  const ordersQuery = useQuery({ queryKey: ["orders", page], queryFn: ({ signal }) => api<OrderPage>(`/api/orders?page=${page}&limit=${PAGE_SIZE}`, { signal }), staleTime: 10_000 });
  const orders = ordersQuery.data?.items ?? [];
  const total = ordersQuery.data?.total ?? 0;
  const restaurantIds = useMemo(() => [...new Set(orders.map(order => order.restaurantId).filter(Boolean))], [orders]);
  const dishIds = useMemo(() => [...new Set(orders.flatMap(order => order.items.map(item => item.dishId)).filter(Boolean))], [orders]);
  const restaurantQueries = useQueries({ queries: restaurantIds.map(id => ({
    queryKey: ["restaurant", id],
    queryFn: ({ signal }: { signal: AbortSignal }) => api<Restaurant>(`/api/restaurants/${encodeURIComponent(id)}`, { signal }),
    staleTime: 300_000,
  })) });
  const dishQueries = useQueries({ queries: dishIds.map(id => ({
    queryKey: ["dish", id],
    queryFn: ({ signal }: { signal: AbortSignal }) => api<Dish>(`/api/dishes/${encodeURIComponent(id)}`, { signal }),
    staleTime: 300_000,
  })) });
  const restaurants = useMemo(() => new Map(restaurantQueries.flatMap(query => {
    const item = query.data;
    return item ? [[item.id || item._id || "", item] as const] : [];
  })), [restaurantQueries]);
  const dishDetails = useMemo(() => new Map(dishQueries.flatMap(query => query.data ? [[query.data._id, query.data] as const] : [])), [dishQueries]);
  const visible = useMemo(() => orders.filter(order => {
    const restaurantName = restaurants.get(order.restaurantId)?.name ?? "";
    return `${order.orderNumber} ${restaurantName} ${order.items.map(item => item.name).join(" ")}`.toLowerCase().includes(debouncedQuery.toLowerCase());
  }), [orders, restaurants, debouncedQuery]);

  const reorder = async (order: Order) => {
    setReordering(order._id);
    setReorderNote("");
    const outcomes: { name: string; ok: boolean }[] = [];
    for (const item of order.items) {
      const before = client.getQueryData<Cart>(["cart"]) ?? null;
      const restaurant = restaurants.get(order.restaurantId);
      const optimisticDish = {
        _id: item.dishId,
        name: item.name,
        price: item.unitPriceSnapshot,
        allergens: item.allergens ?? [],
        isVeg: item.isVeg,
        spiceLevel: item.spiceLevel,
      };
      writeCart(client, addDishOptimistically(before, optimisticDish, Math.min(10, item.quantity), order.restaurantId, restaurant?.deliveryFee ?? before?.deliveryFee ?? 0));
      try {
        const dish = await api<Dish>(`/api/dishes/${encodeURIComponent(item.dishId)}`);
        if (!dish.isAvailable) {
          writeCart(client, before);
          outcomes.push({ name: item.name, ok: false });
          continue;
        }
        const nextCart = await api<Cart>("/api/cart/items", { method: "POST", body: JSON.stringify({ dishId: item.dishId, quantity: Math.min(10, item.quantity) }) });
        writeCart(client, nextCart);
        outcomes.push({ name: item.name, ok: true });
      } catch {
        writeCart(client, before);
        outcomes.push({ name: item.name, ok: false });
      }
    }
    const failures = outcomes.filter(item => !item.ok);
    const note = failures.length
      ? `Added ${outcomes.length - failures.length} item(s). Could not add ${failures.map(item => item.name).join(", ")}; menu or cart may have changed.`
      : "Current menu availability and backend prices were checked. Review your cart before checkout.";
    setReorderNote(note);
    if (failures.length) toast.error(note); else toast.success("Reorder checked against the current menu.");
    setReordering("");
  };

  return <div className="inner-page"><PageTitle eyebrow="GOOD THINGS, DELIVERED" title="Your orders." subtitle="Past plates, and the one that’s on its way."/><label className="order-search"><span className="sr-only">Search orders on this page</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search this page by order, restaurant or dish…"/></label>
    {reorderNote && <div className="success-message" role="status">{reorderNote} <Link href="/cart" className="text-link">Review cart ↗</Link></div>}
    {ordersQuery.isError && <div className="page-error" role="alert">{ordersQuery.error.message} <button className="text-link" onClick={() => void ordersQuery.refetch()}>Try again</button></div>}
    {ordersQuery.isPending ? <div className="loading-page"><Spinner/> Finding your orders</div> : !orders.length ? <div className="empty-state"><h2>Your story starts with a first bite.</h2><p>When you place an order, you’ll find it here.</p><Link className="button button-coral" href="/restaurants">Find something good ↗</Link></div> : !visible.length ? <div className="empty-state"><h2>No orders match that page search.</h2><button className="button button-dark" onClick={() => setQuery("")}>Clear search</button></div> : <><div className="orders-list">{visible.map(order => {
      const restaurantName = restaurants.get(order.restaurantId)?.name || "Restaurant";
      return <article className="order-card" key={order._id}><div className="order-card-top"><div><span className="eyebrow">{new Date(order.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" }).toUpperCase()}</span><h2>{order.orderNumber}</h2><p className="order-restaurant-name">{restaurantName}</p></div><span className={`order-status status-${order.status.toLowerCase()}`}>{order.status.replaceAll("_", " ")}</span></div><div className="order-items-list">{order.items.map(item => <div className="order-item-row" key={item.dishId}><div className="order-item-image">{dishDetails.get(item.dishId)?.imageUrl ? <Image src={dishDetails.get(item.dishId)!.imageUrl!} alt="" width={48} height={48} unoptimized/> : <span aria-hidden="true">🍽</span>}</div><span>{item.quantity}× {item.name}</span></div>)}</div><div className="order-card-bottom"><strong>{moneyFixed(order.total)}</strong><div><Link href={`/orders/${order._id}`} className="text-link">Order details ↗</Link>{["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"].includes(order.status) && <Link href={`/orders/${order._id}`} className="text-link">Track order ↗</Link>}<button className="text-link" disabled={reordering === order._id} onClick={() => void reorder(order)}>{reordering === order._id ? "Checking menu…" : "Reorder ↗"}</button></div></div></article>;
    })}</div><div className="pagination"><button className="quiet-button" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button><span>Page {page} of {Math.max(1, Math.ceil(total / PAGE_SIZE))} · {total} orders</span><button className="quiet-button" disabled={page * PAGE_SIZE >= total} onClick={() => setPage(value => value + 1)}>Next</button></div></>}
  </div>;
}
