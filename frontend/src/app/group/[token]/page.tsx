"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, money } from "@/lib/api";
import { PageTitle, Spinner } from "@/components/shell";
import { RestaurantDetailView } from "@/app/restaurants/[id]/page";

type GroupItem = {
  memberUserId: string;
  memberName: string;
  dishId: string;
  name: string;
  quantity: number;
  unitPriceSnapshot: number;
  itemTotal: number;
  isVeg: boolean;
  allergens: string[];
};
type GroupCart = {
  groupId: string;
  currentUserId: string;
  hostUserId: string;
  hostName: string;
  restaurant: { id: string; name: string; cuisine: string; city: string; isOpen: boolean; etaMinutes: number };
  members: { userId: string; name: string; itemCount: number; totalPaise: number }[];
  items: GroupItem[];
  status: "OPEN" | "LOCKED" | "PLACED";
  isOwner: boolean;
  canAdd: boolean;
  expiresAt: string;
  subtotal: number;
  deliveryFee: number;
  tax: number;
  total: number;
};

export default function GroupCartPage() {
  const { token } = useParams<{ token: string }>();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["group-cart", token],
    queryFn: ({ signal }) => api<GroupCart>(`/api/group/${encodeURIComponent(token)}`, { signal }),
    refetchInterval: 3000,
  });
  const mutate = useMutation({
    mutationFn: ({ action, dishId }: { action: "remove" | "lock" | "place"; dishId?: string }) => {
      if (action === "remove") return api<GroupCart>(`/api/group/${encodeURIComponent(token)}/items/${encodeURIComponent(dishId!)}`, { method: "DELETE" });
      return api<GroupCart | { orderId: string }>(`/api/group/${encodeURIComponent(token)}/${action}`, { method: "POST" });
    },
    onSuccess: data => {
      if ("groupId" in data) client.setQueryData(["group-cart", token], data);
      else toast.success("Group order placed.");
      void query.refetch();
    },
    onError: error => toast.error(error instanceof Error ? error.message : "Could not update this group order."),
  });
  if (query.isPending) return <div className="loading-page"><Spinner/> Joining group cart</div>;
  if (query.isError) return <div className="inner-page"><div className="page-error" role="alert">{query.error.message} <Link className="button button-coral" href="/restaurants">Create a new order ↗</Link></div></div>;
  const group = query.data;
  return <><div className="inner-page group-status-page"><PageTitle eyebrow="GROUP ORDER" title={group.restaurant.name} subtitle={`${group.restaurant.cuisine} · ${group.restaurant.city} · ${group.restaurant.etaMinutes} min`}/>
    <div className="group-cart-panel"><div className="group-cart-head"><div><span className="eyebrow">{group.isOwner ? "YOU ARE THE HOST" : `JOINED WITH ${group.hostName}`}</span><h2>{group.status === "OPEN" ? "Everyone can add" : group.status === "LOCKED" ? "Order locked" : "Order placed"}</h2></div><strong>{money(group.total)}</strong></div>
      <div className="group-member-split">{group.members.map(member => <span key={member.userId}><b>{member.name}</b>{member.itemCount} item{member.itemCount === 1 ? "" : "s"} · {money(member.totalPaise)}</span>)}</div>
      <div className="group-cart-items">{group.items.length ? group.items.map(item => <div key={`${item.memberUserId}-${item.dishId}`}><span><b>{item.memberName}</b> · {item.quantity}× {item.name}</span><span>{money(item.itemTotal)}{item.memberUserId === group.currentUserId && group.canAdd && <button type="button" className="text-link" onClick={() => mutate.mutate({ action: "remove", dishId: item.dishId })}>Remove</button>}</span></div>) : <p>No one has added an item yet.</p>}</div>
      {group.isOwner && group.status === "OPEN" && <button type="button" className="button button-dark" disabled={mutate.isPending} onClick={() => mutate.mutate({ action: "lock" })}>Lock group order</button>}
      {group.isOwner && group.status === "LOCKED" && <button type="button" className="button button-coral" disabled={mutate.isPending} onClick={() => mutate.mutate({ action: "place" })}>Place group order</button>}
      <small>Group link expires {new Date(group.expiresAt).toLocaleString("en-IN")}.</small>
    </div></div><RestaurantDetailView id={group.restaurant.id} groupToken={token}/></>;
}
