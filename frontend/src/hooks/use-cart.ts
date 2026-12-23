"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Cart } from "@/lib/api";
export const CART_QUERY_KEY = ["cart"] as const;
export function useCartQuery() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: CART_QUERY_KEY, queryFn: ({ signal }) => api<Cart>("/api/cart", { signal }), staleTime: 5_000 });
  const refresh = () => client.invalidateQueries({ queryKey: CART_QUERY_KEY });
  return { ...query, refresh };
}
