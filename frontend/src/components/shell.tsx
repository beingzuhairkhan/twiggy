"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDown, Clock3, Compass, Heart, MapPin, Settings2, ShoppingCart, Sparkles, Store, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, api, session, type Cart, type User } from "@/lib/api";
import { useAuthStore } from "@/stores/auth.store";
import { useCartStore } from "@/stores/cart.store";
import { CART_QUERY_KEY } from "@/hooks/use-cart";

const nav = [
  { label: "Discover", href: "/", Icon: Compass },
  { label: "AI Genie", href: "/genie", Icon: Sparkles },
  { label: "Restaurants", href: "/restaurants", Icon: Store },
  { label: "Favorites", href: "/favorites", Icon: Heart },
  { label: "My orders", href: "/orders", Icon: Clock3 },
];

const authRequiredPrefixes = ["/genie", "/cart", "/checkout", "/orders", "/favorites", "/profile", "/settings", "/onboarding", "/group"];
const requiresAuth = (path: string) => authRequiredPrefixes.some(prefix => path === prefix || path.startsWith(`${prefix}/`));

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const client = useQueryClient();
  const user = useAuthStore(state => state.user);
  const syncUser = useAuthStore(state => state.sync);
  const setCart = useCartStore(state => state.setCart);
  const cart = useCartStore(state => state.cart);
  const clearCart = useCartStore(state => state.clear);
  const count = cart?.items.reduce((total, item) => total + item.quantity, 0) ?? 0;
  const [ready, setReady] = useState(false);
  const [deliveryCity, setDeliveryCity] = useState("");
  useEffect(() => {
    const mode = path === "/genie" || path.startsWith("/genie/") ? "genie" : "page";
    document.documentElement.dataset.scrollMode = mode;
    document.body.dataset.scrollMode = mode;
  }, [path]);
  useEffect(() => {
    const sync = async () => {
      setReady(true);
      const owner = session.owner;
      const cityKey = owner ? `twiggy_delivery_city_${owner}` : null;
      setDeliveryCity(cityKey ? sessionStorage.getItem(cityKey) ?? "" : "");
      if (!session.access) { syncUser(null); clearCart(); client.setQueryData(CART_QUERY_KEY, null); return; }
      try {
        const me = await api<User>("/api/auth/me");
        syncUser(me);
        const city = me.city?.trim() ?? "";
        if (cityKey) {
          if (city) sessionStorage.setItem(cityKey, city);
          else sessionStorage.removeItem(cityKey);
        }
        setDeliveryCity(city);
        const cart = await api<Cart>("/api/cart");
        setCart(cart); client.setQueryData(CART_QUERY_KEY, cart);
      } catch (error) {
        clearCart();
        client.setQueryData(CART_QUERY_KEY, null);
        if (error instanceof ApiError && error.status === 401) {
          if (cityKey) sessionStorage.removeItem(cityKey);
          setDeliveryCity("");
          session.clear();
          syncUser(null);
          if (requiresAuth(path)) {
            sessionStorage.setItem("twiggy_auth_next", path);
            router.replace(`/login?next=${encodeURIComponent(path)}`);
          }
        } else {
          console.error("Failed to refresh the authenticated shell.", error);
        }
      }
    };
    void sync();
    window.addEventListener("twiggy:auth", sync);
    return () => { window.removeEventListener("twiggy:auth", sync); };
  }, [path, router, syncUser, setCart, clearCart, client]);
  useEffect(() => {
    if (ready && !session.access && requiresAuth(path)) {
      sessionStorage.setItem("twiggy_auth_next", path);
      router.replace(`/login?next=${encodeURIComponent(path)}`);
    }
  }, [path, ready, router]);
  if (path === "/login" || path === "/signup" || path === "/onboarding") return <>{children}</>;
  const logout = async () => {
    try { await api("/api/auth/logout", { method: "POST", body: JSON.stringify({ refreshToken: session.refresh }) }, false); } catch {}
    session.clear(); router.push("/");
  };
  return <div className="app-frame">
    <aside className="sidebar">
      <Link className="brand" href="/"><span className="brand-mark">t</span><span>twiggy<span className="brand-light">genie</span></span></Link>
      <div className="side-caption">YOUR TABLE</div>
      <nav className="side-nav">{nav.map(({ label, href, Icon }) => <Link key={href} href={href} className={`nav-item ${path === href || (href !== "/" && path.startsWith(href)) ? "active" : ""}`}><span className="nav-icon"><Icon size={18} strokeWidth={2.2} aria-hidden="true"/></span>{label}{label === "AI Genie" && <span className="new-pill">AI</span>}</Link>)}</nav>
      <div className="side-bottom"><div className="side-caption">ACCOUNT</div><Link className={`nav-item ${path === "/profile" ? "active" : ""}`} href="/profile"><span className="nav-icon"><UserRound size={18} strokeWidth={2.2} aria-hidden="true"/></span>Profile</Link><Link className="nav-item" href="/settings"><span className="nav-icon"><Settings2 size={18} strokeWidth={2.2} aria-hidden="true"/></span>Settings</Link><div className="side-promo"><span className="promo-spark">✧</span><strong>A little magic<br/>goes a long way.</strong><span>Let Genie find your next favourite.</span><Link href="/genie">Talk to Genie <span>↗</span></Link></div>
      {ready && <div className="account-row">{user ? <><div className="avatar">{user.name.slice(0, 1).toUpperCase()}</div><div className="account-copy"><strong>{user.name}</strong><span>{user.email}</span></div><button className="icon-button tiny" aria-label="Sign out" onClick={logout}>↗</button></> : <><div className="avatar ghost">✦</div><div className="account-copy"><strong>Your account</strong><span>Sign in to get started</span></div><Link className="login-mini" href="/login">Log in</Link></>}</div>}</div>
    </aside>
    <main className="main-shell"><header className="topbar"><div className="location"><MapPin className="pin" size={18} strokeWidth={2.4} aria-hidden="true"/><div><span className="top-label">DELIVERING TO</span><button className="location-value" type="button" aria-label="Delivery location"><strong>{user?.city || deliveryCity || "Bengaluru"}</strong><ChevronDown size={14} strokeWidth={2.3} aria-hidden="true"/></button></div></div><div className="top-actions"><Link href="/cart" className="cart-button" aria-label={`Cart${count > 0 ? `, ${count} items` : ""}`}><ShoppingCart size={21} strokeWidth={2.2} aria-hidden="true"/>{count > 0 && <b>{count}</b>}</Link>{user ? <Link href="/profile" className="top-avatar">{user.name.slice(0,1).toUpperCase()}</Link> : <Link href="/login" className="button button-dark button-small">Sign in</Link>}</div></header><div className="page-content">{children}</div></main>
    <nav className="mobile-nav">{nav.slice(0,4).map(({ label, href, Icon }) => <Link key={href} href={href} className={path === href ? "selected" : ""}><span><Icon size={18} strokeWidth={2.2} aria-hidden="true"/></span>{label}</Link>)}<Link href="/cart" className={path === "/cart" ? "selected" : ""} aria-label={`Cart${count > 0 ? `, ${count} items` : ""}`}><span className="mobile-cart-icon"><ShoppingCart size={18} strokeWidth={2.2} aria-hidden="true"/>{count > 0 && <i>{count}</i>}</span></Link></nav>
  </div>;
}

export function PageTitle({ eyebrow, title, subtitle, action }: { eyebrow?: string; title: string; subtitle?: string; action?: React.ReactNode }) { return <div className="page-title-row"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{action}</div>; }
export function Spinner() { return <span className="spinner" aria-label="Loading" />; }
