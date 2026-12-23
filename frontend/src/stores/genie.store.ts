import { create } from "zustand";
type GenieState = { conversationId: string; setConversationId: (id: string) => void; reset: () => void };
export const useGenieStore = create<GenieState>(set => ({ conversationId: "", setConversationId: conversationId => set({ conversationId }), reset: () => set({ conversationId: "" }) }));
