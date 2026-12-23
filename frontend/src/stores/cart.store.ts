import { create } from "zustand";
import type { Cart } from "@/lib/api";
type CartState = { cart: Cart; setCart: (cart: Cart) => void; clear: () => void };
export const useCartStore = create<CartState>(set => ({ cart: null, setCart: cart => set({ cart }), clear: () => set({ cart: null }) }));
