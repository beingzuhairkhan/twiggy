import { create } from "zustand";
import { session, type User } from "@/lib/api";
type AuthState = { user: User | null; sync: (user: User | null) => void; clear: () => void };
export const useAuthStore = create<AuthState>(set => ({ user: null, sync: user => set({ user }), clear: () => { session.clear(); set({ user: null }); } }));
