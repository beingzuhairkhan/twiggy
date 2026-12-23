import { create } from "zustand";
type UIState = { cartOpen: boolean; setCartOpen: (open: boolean | ((current: boolean) => boolean)) => void };
export const useUIStore = create<UIState>(set => ({ cartOpen: false, setCartOpen: open => set(state => ({ cartOpen: typeof open === "function" ? open(state.cartOpen) : open })) }));
