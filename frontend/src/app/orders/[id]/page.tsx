"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { API_URL, api, money, session } from "@/lib/api";
import { PageTitle, Spinner } from "@/components/shell";

type Status = "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";
type Order = { _id: string; orderNumber: string; status: Status; total: number; items: { name: string; quantity: number; itemTotal: number }[]; createdAt: string; estimatedDeliveryTime?: string; statusHistory: { status: Status; timestamp: string; note?: string }[] };
const statuses: Status[] = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const labels = ["Order placed", "Restaurant accepted", "Preparing your food", "On the way", "Delivered"];

export default function Tracking() {
  const queryClient = useQueryClient();
  const { id } = useParams<{ id: string }>();
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [connection, setConnection] = useState("Connecting to live order updates…");
  const [cancel, setCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const previous = useRef<Status | null>(null);

  const refresh = useCallback(async (fromEvent = false) => {
    try {
      const [tracking, details] = await Promise.all([api<{ status: Status; statusHistory: Order["statusHistory"]; estimatedDeliveryTime?: string }>(`/api/orders/${id}/tracking`), api<Order>(`/api/orders/${id}`)]);
      const next = { ...details, ...tracking };
      if (fromEvent && previous.current && previous.current !== next.status) setNotice(`Order update: ${next.status.replaceAll("_", " ")}`);
      if (fromEvent) void queryClient.invalidateQueries({ queryKey: ["orders"] });
      previous.current = next.status; setOrder(next); setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Tracking is unavailable."); }
  }, [id, queryClient]);

  useEffect(() => {
    let live = true;
    let retry = 0;
    let controller: AbortController | undefined;
    const initial = window.setTimeout(() => void refresh(), 0);
    const connect = async () => {
      while (live) {
        controller = new AbortController();
        try {
          const response = await fetch(`${API_URL}/api/events/stream`, { headers: { Authorization: `Bearer ${session.access}` }, signal: controller.signal });
          if (!response.ok || !response.body) throw new Error("Order updates are temporarily disconnected.");
          setConnection("Live order updates connected");
          retry = 0;
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          while (live) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const frames = buffer.split(/\r?\n\r?\n/);
            buffer = frames.pop() || "";
            for (const frame of frames) {
              const event = frame.match(/^event:\s*(.+)$/m)?.[1];
              if (event === "order_status" || event?.startsWith("order.")) {
                const status = event === "order_status" ? (JSON.parse(frame.match(/^data:\s*(.+)$/m)?.[1] || "{}") as { status?: string }).status : event.slice("order.".length).toUpperCase();
                if (status && localStorage.getItem("twiggy_order_notifications") === "on" && "Notification" in window && Notification.permission === "granted") { new Notification("Twiggy order update", { body: status.replaceAll("_", " "), tag: `twiggy-order-${id}` }); }
                const raw = frame.match(/^data:\s*(.+)$/m)?.[1];
                try { const payload = raw ? JSON.parse(raw) as { orderId?: string } : null; if (!payload?.orderId || payload.orderId === id) void refresh(true); }
                catch { void refresh(true); }
              }
            }
          }
        } catch {
          if (!live) break;
          setConnection("Reconnecting to live order updates…");
          await refresh();
          await new Promise(resolve => window.setTimeout(resolve, Math.min(8000, 1000 * 2 ** retry++)));
        }
      }
    };
    if (session.access) void connect();
    const toastTimer = window.setInterval(() => setNotice(""), 6000);
    return () => { window.clearTimeout(initial); window.clearInterval(toastTimer); live = false; controller?.abort(); };
  }, [id, refresh]);

  const cancelOrder = async () => {
    setBusy(true);
    try { await api(`/api/orders/${id}/cancel`, { method: "POST", body: JSON.stringify({ reason: "Cancelled by customer" }) }); setCancel(false); await refresh(true); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not cancel this order."); }
    finally { setBusy(false); }
  };

  if (!order) return <div className="inner-page"><PageTitle eyebrow="ORDER TRACKING" title="Your order."/>{error ? <div className="page-error" role="alert">{error} <button className="text-link" onClick={() => void refresh()}>Retry</button></div> : <div className="loading-page"><Spinner/> Getting the latest status</div>}</div>;
  const current = order.status;
  const position = statuses.indexOf(current);
  return <div className="inner-page"><Link href="/orders" className="back-cart">← All orders</Link><PageTitle eyebrow={`ORDER ${order.orderNumber}`} title={current === "DELIVERED" ? "That was a good one." : current === "CANCELLED" ? "Order cancelled." : "The good stuff is coming."} subtitle={order.estimatedDeliveryTime ? `Estimated delivery ${new Date(order.estimatedDeliveryTime).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}` : "We’ll keep you posted as things move."}/><div className="tracking-connection" role="status"><i className={connection.startsWith("Live") ? "connected" : ""}/>{connection}</div>{notice && <div className="tracking-live-toast" role="status">{notice}</div>}{error && <div className="page-error" role="alert">{error}</div>}<div className="tracking-layout"><section className="tracking-card"><div className="tracking-top"><span className={`status-icon ${current.toLowerCase()}`}>{current === "CANCELLED" ? "×" : "✦"}</span><div><span className="eyebrow">RIGHT NOW</span><h2>{current.replaceAll("_", " ")}</h2><p>{order.statusHistory?.at(-1)?.note || "We’ll update this page when the restaurant moves things along."}</p></div></div>{current === "CANCELLED" ? <p className="order-cancelled-note">This order was cancelled by the backend.</p> : <div className="timeline">{statuses.map((status, index) => <div className={`timeline-step ${index < position ? "complete" : ""} ${status === current ? "current" : ""}`} key={status}><span className="timeline-dot">{index < position ? "✓" : index + 1}</span><div><strong>{labels[index]}</strong>{order.statusHistory?.find(item => item.status === status) && <small>{new Date(order.statusHistory.find(item => item.status === status)!.timestamp).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</small>}</div></div>)}</div>}{["PLACED", "ACCEPTED"].includes(current) && <button className="quiet-button cancel-order" onClick={() => setCancel(true)}>Cancel order</button>}{cancel && <div className="cancel-confirm" role="dialog" aria-modal="true" aria-labelledby="cancel-title"><h3 id="cancel-title">Cancel this order?</h3><p>The restaurant may already be getting started. The backend will confirm whether cancellation is allowed.</p><button className="quiet-button" onClick={() => setCancel(false)}>Keep order</button><button className="button button-coral" disabled={busy} onClick={() => void cancelOrder()}>{busy ? "Cancelling…" : "Confirm cancellation"}</button></div>}</section><aside className="bill-card"><div className="eyebrow">WHAT’S COMING</div><h3>Your order</h3>{order.items.map((item, index) => <div className="checkout-item" key={`${item.name}-${index}`}><span>{item.quantity}× {item.name}</span><b>{money(item.itemTotal)}</b></div>)}<div className="bill-total"><span>Total</span><strong>{money(order.total)}</strong></div></aside></div></div>;
}
