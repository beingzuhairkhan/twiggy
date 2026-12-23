"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, money } from "@/lib/api";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { PageTitle, Spinner } from "@/components/shell";
type Order = { _id: string; orderNumber: string; status: string; total: number; createdAt: string; items: { dishId: string; name: string; quantity: number }[] };
type OrderPage = { items: Order[]; total: number; page: number; limit: number };
const PAGE_SIZE = 20;
export default function Orders() {
  const client = useQueryClient(); const [page, setPage] = useState(1); const [query, setQuery] = useState(""); const [reordering, setReordering] = useState(""); const [reorderNote, setReorderNote] = useState("");
  const debouncedQuery = useDebouncedValue(query.trim(), 250);
  const ordersQuery = useQuery({ queryKey: ["orders", page], queryFn: ({ signal }) => api<OrderPage>(`/api/orders?page=${page}&limit=${PAGE_SIZE}`, { signal }), staleTime: 10_000 });
  const orders = useMemo(() => ordersQuery.data?.items ?? [], [ordersQuery.data]); const total = ordersQuery.data?.total ?? 0;
  const visible = useMemo(() => orders.filter(order => `${order.orderNumber} ${order.items.map(item => item.name).join(" ")}`.toLowerCase().includes(debouncedQuery.toLowerCase())), [orders, debouncedQuery]);
  const reorder = async (order: Order) => {
    setReordering(order._id); setReorderNote(""); const outcomes: { name: string; ok: boolean }[] = [];
    for (const item of order.items) { try { const dish = await api<{ isAvailable: boolean }>(`/api/dishes/${encodeURIComponent(item.dishId)}`); if (!dish.isAvailable) { outcomes.push({ name: item.name, ok: false }); continue; } await api("/api/cart/items", { method: "POST", body: JSON.stringify({ dishId: item.dishId, quantity: Math.min(10, item.quantity) }) }); outcomes.push({ name: item.name, ok: true }); } catch { outcomes.push({ name: item.name, ok: false }); } }
    const failures = outcomes.filter(item => !item.ok); await client.invalidateQueries({ queryKey: ["cart"] }); window.dispatchEvent(new Event("twiggy:cart"));
    const note = failures.length ? `Added ${outcomes.length - failures.length} item(s). Could not add ${failures.map(item => item.name).join(", ")}; menu or cart may have changed.` : "Current menu availability and backend prices were checked. Review your cart before checkout.";
    setReorderNote(note); toast.success("Reorder checked against the current menu."); setReordering("");
  };
  return <div className="inner-page"><PageTitle eyebrow="GOOD THINGS, DELIVERED" title="Your orders." subtitle="Past plates, and the one that’s on its way."/><label className="order-search"><span className="sr-only">Search orders on this page</span><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search this page by order or dish…"/></label>
    {reorderNote && <div className="success-message" role="status">{reorderNote} <Link href="/cart" className="text-link">Review cart ↗</Link></div>}
    {ordersQuery.isError && <div className="page-error" role="alert">{ordersQuery.error.message} <button className="text-link" onClick={() => void ordersQuery.refetch()}>Try again</button></div>}
    {ordersQuery.isPending ? <div className="loading-page"><Spinner/> Finding your orders</div> : !orders.length ? <div className="empty-state"><h2>Your story starts with a first bite.</h2><p>When you place an order, you’ll find it here.</p><Link className="button button-coral" href="/restaurants">Find something good ↗</Link></div> : !visible.length ? <div className="empty-state"><h2>No orders match that page search.</h2><button className="button button-dark" onClick={() => setQuery("")}>Clear search</button></div> : <><div className="orders-list">{visible.map(order => <article className="order-card" key={order._id}><div className="order-card-top"><div><span className="eyebrow">{new Date(order.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" }).toUpperCase()}</span><h2>{order.orderNumber}</h2></div><span className={`order-status status-${order.status.toLowerCase()}`}>{order.status.replaceAll("_", " ")}</span></div><div className="order-items-summary">{order.items.map(item => `${item.quantity}× ${item.name}`).join(" · ")}</div><div className="order-card-bottom"><strong>{money(order.total)}</strong><div><Link href={`/orders/${order._id}`} className="text-link">Order details ↗</Link>{["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"].includes(order.status) && <Link href={`/orders/${order._id}`} className="text-link">Track order ↗</Link>}<button className="text-link" disabled={reordering === order._id} onClick={() => void reorder(order)}>{reordering === order._id ? "Checking menu…" : "Reorder ↗"}</button></div></div></article>)}</div><div className="pagination"><button className="quiet-button" disabled={page <= 1} onClick={() => setPage(v => v - 1)}>Previous</button><span>Page {page} of {Math.max(1, Math.ceil(total / PAGE_SIZE))} · {total} orders</span><button className="quiet-button" disabled={page * PAGE_SIZE >= total} onClick={() => setPage(v => v + 1)}>Next</button></div></>}
  </div>;
}
