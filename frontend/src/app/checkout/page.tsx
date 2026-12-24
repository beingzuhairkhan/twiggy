"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, money, type Cart, type User } from "@/lib/api";
import { callTool } from "@/lib/mcp";
import { PageTitle, Spinner } from "@/components/shell";
import { writeCart } from "@/lib/cart-cache";

type Preview = {
  confirmationId: string;
  cartSummary: { items: { dishId?: string; name: string; quantity: number; itemTotal: number }[]; cartVersion: number };
  restaurant: { name: string; etaMinutes: number };
  pricing: { subtotal: number; deliveryFee: number; tax: number; total: number };
  expiresAt: string;
  highValueNotice?: string;
};

export default function Checkout() {
  const queryClient = useQueryClient();
  const [cart, setCart] = useState<Cart>();
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [highValueConfirm, setHighValueConfirm] = useState(false);
  const [error, setError] = useState("");
  const [order, setOrder] = useState<{ orderId: string; orderNumber: string } | null>(null);
  const [now, setNow] = useState(0);
  const load = useCallback(async () => {
    setLoading(true);
    try { const [nextCart, nextUser] = await Promise.all([api<Cart>("/api/cart"), api<User>("/api/users/profile")]); setCart(nextCart); writeCart(queryClient, nextCart); setUser(nextUser); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load checkout."); }
    finally { setLoading(false); }
  }, [queryClient]);
  useEffect(() => { const timer = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(timer); }, [load]);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  useEffect(() => {
    if (!preview) return;
    let active = true;
    const timer = window.setInterval(() => { void api<Cart>("/api/cart").then(value => { if (active) { setCart(value); writeCart(queryClient, value); } }).catch(cause => { if (active) console.error("Could not refresh checkout cart.", cause); }); }, 4000);
    return () => { active = false; window.clearInterval(timer); };
  }, [preview, queryClient]);
  const expired = Boolean(preview && new Date(preview.expiresAt).getTime() <= now);
  const changed = Boolean(preview && (!cart || preview.cartSummary.cartVersion !== cart.version));

  const makePreview = async () => {
    if (!user?.address?.trim()) { setError("Add a delivery address to your profile before previewing this order."); return; }
    setBusy(true); setError(""); setConfirm(false); setHighValueConfirm(false);
    try {
      const next = await callTool<Preview>("preview_order", { deliveryAddress: { address: user.address.trim(), city: user.city || "" } });
      setPreview(next);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create order preview."); }
    finally { setBusy(false); }
  };

  const place = async () => {
    if (!preview || placing || expired || changed || !confirm || (preview.highValueNotice && !highValueConfirm)) return;
    setPlacing(true); setError("");
    try {
      const result = await api<{ orderId: string; orderNumber: string }>("/api/orders", { method: "POST", body: JSON.stringify({ confirmationId: preview.confirmationId, idempotencyKey: crypto.randomUUID(), ...(preview.highValueNotice ? { explicitHighValueConfirmation: true } : {}) }) }, false);
      writeCart(queryClient, null);
      await queryClient.invalidateQueries({ queryKey: ["orders"] });
      setOrder(result);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Order could not be placed. Please preview your cart again."); setPreview(null); setConfirm(false); setHighValueConfirm(false); await load(); }
    finally { setPlacing(false); }
  };

  if (order) return <div className="inner-page"><div className="success-card"><div className="success-mark">✓</div><div className="eyebrow">IT’S OFFICIALLY ON ITS WAY</div><h1>That was a <em>good call.</em></h1><p>Your order <strong>{order.orderNumber}</strong> is in. The restaurant has everything it needs to get cooking.</p><Link href={`/orders/${order.orderId}`} className="button button-coral">Track your order ↗</Link></div></div>;
  if (loading) return <div className="loading-page"><Spinner/> Loading your checkout</div>;
  return <div className="inner-page"><PageTitle eyebrow="THE LAST LITTLE CHECK" title="Review your order." subtitle="Nothing gets placed until you say so."/>{error && <div className="page-error" role="alert">{error}</div>}{!cart?.items.length ? <div className="empty-state"><h2>Your cart is empty.</h2><Link href="/restaurants" className="button button-coral">Find something good ↗</Link></div> : <div className="checkout-layout"><section className="checkout-main">
    <div className="checkout-step"><span className="step-number">01</span><div className="step-content"><div className="step-head"><h2>Delivery details</h2><Link href="/profile" className="text-link">Edit ↗</Link></div><div className="address-card"><span>⌖</span><div><strong>{user?.name ?? "Your address"}</strong><p>{user?.address || "Add a delivery address in your profile before placing your order."}{user?.city ? `, ${user.city}` : ""}</p></div></div>{!user?.address && <Link href="/profile" className="text-link">Add delivery address ↗</Link>}</div></div>
    <div className="checkout-step"><span className="step-number">02</span><div className="step-content"><div className="step-head"><h2>Order summary</h2><Link href="/cart" className="text-link">Edit cart ↗</Link></div>{cart.items.map(item => <div className="checkout-item" key={item.dishId}><span>{item.quantity}× {item.name}</span><b>{money(item.itemTotal)}</b></div>)}<div className="checkout-total"><span>Total</span><strong>{money(cart.total)}</strong></div></div></div>
    <div className="checkout-step"><span className="step-number">03</span><div className="step-content"><h2>Preview with the restaurant</h2><p className="step-subtitle">We’ll verify availability, pricing, delivery time and your food preferences.</p>{!user?.address && <p className="page-error" role="status">A delivery address is required. <Link href="/profile" className="text-link">Add your address ↗</Link></p>}{!preview || expired || changed ? <>{preview && (expired || changed) && <div className="page-error" role="status">{expired ? "This preview expired." : "Your cart changed after this preview."} Please review a fresh preview before confirming.</div>}<button className="button button-coral" onClick={() => void makePreview()} disabled={busy || !user?.address?.trim()}>{busy ? <><span className="spinner"/> Checking your order</> : <>Get order preview ↗</>}</button></> : <div className="preview-box"><div className="preview-title"><span>✓</span><div><strong>Review the confirmed details.</strong><small>Checked with {preview.restaurant.name}</small></div><span className="preview-expiry">Expires in {Math.max(0, Math.ceil((new Date(preview.expiresAt).getTime() - now) / 60000))} min</span></div>{preview.cartSummary.items.map((item, index) => <div className="checkout-item" key={item.dishId || index}><span>{item.quantity}× {item.name}</span><b>{money(item.itemTotal * 100)}</b></div>)}<div className="preview-meta"><span>Estimated delivery</span><strong>{preview.restaurant.etaMinutes} min</strong></div><div className="checkout-total"><span>Confirmed total</span><strong>{money(preview.pricing.total * 100)}</strong></div>{preview.highValueNotice && <div className="high-value-note">{preview.highValueNotice}</div>}<div className="explicit-confirm"><label><input type="checkbox" checked={confirm} onChange={event => setConfirm(event.target.checked)}/> I’ve reviewed the restaurant, items and total and want to place this order.</label>{preview.highValueNotice && <label><input type="checkbox" checked={highValueConfirm} onChange={event => setHighValueConfirm(event.target.checked)}/> I understand this is a high-value order and confirm the additional amount.</label>}<button className="button button-coral" disabled={!confirm || Boolean(preview.highValueNotice && !highValueConfirm) || placing || expired || changed} onClick={() => void place()}>{placing ? <><span className="spinner"/> Placing order</> : <>Confirm and place order ↗</>}</button></div></div>}</div></div>
  </section><aside className="checkout-aside"><div className="bill-card"><div className="eyebrow">YOUR PAYMENT SUMMARY</div><div className="bill-lines"><div><span>Items</span><b>{money(cart.subtotal)}</b></div><div><span>Delivery</span><b>{money(cart.deliveryFee)}</b></div><div><span>Taxes</span><b>{money(cart.tax)}</b></div></div><div className="bill-total"><span>Total</span><strong>{money(cart.total)}</strong></div><p className="checkout-aside-note">The final price is checked again before your order is placed.</p></div><Link href="/cart" className="back-cart">← Back to cart</Link></aside></div>}</div>;
}
