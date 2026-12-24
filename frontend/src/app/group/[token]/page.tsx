"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api, money, type Cart } from "@/lib/api";
import { PageTitle, Spinner } from "@/components/shell";

type GroupCart = {
  token: string;
  ownerUserId: string;
  participantCount: number;
  isOwner: boolean;
  expiresAt: string;
  cart: Cart;
};

export default function GroupCartPage() {
  const { token } = useParams<{ token: string }>();
  const query = useQuery({
    queryKey: ["group-cart", token],
    queryFn: ({ signal }) => api<GroupCart>(`/api/group-carts/${encodeURIComponent(token)}`, { signal }),
  });
  if (query.isPending) return <div className="loading-page"><Spinner/> Joining group cart</div>;
  if (query.isError) return <div className="inner-page"><div className="page-error" role="alert">{query.error.message} <button className="text-link" onClick={() => void query.refetch()}>Try again</button></div></div>;
  const group = query.data;
  const cart = group.cart;
  return <div className="inner-page"><PageTitle eyebrow="GROUP ORDER" title="One cart, everyone’s favourites." subtitle={`${group.participantCount} ${group.participantCount === 1 ? "person" : "people"} in this group cart.`}/><div className="group-cart-panel"><div className="group-cart-head"><div><span className="eyebrow">{group.isOwner ? "YOU CREATED THIS CART" : "YOU JOINED THIS CART"}</span><h2>{cart?.items.length ? `${cart.items.length} shared item${cart.items.length === 1 ? "" : "s"}` : "The cart is ready"}</h2></div><strong>{money(cart?.total ?? 0)}</strong></div>{cart?.items.length ? <div className="group-cart-items">{cart.items.map(item => <div key={item.dishId}><span>{item.quantity}× {item.name}</span><b>{money(item.itemTotal)}</b></div>)}</div> : <p>Add a restaurant favourite from the shared link.</p>}<div className="group-cart-actions"><Link className="button button-coral" href={`/restaurants?group=${encodeURIComponent(group.token)}`}>Browse restaurants ↗</Link>{group.isOwner && <Link className="button button-dark" href="/checkout">Review and place order ↗</Link>}</div><small>Group links expire {new Date(group.expiresAt).toLocaleString("en-IN")}.</small></div></div>;
}
