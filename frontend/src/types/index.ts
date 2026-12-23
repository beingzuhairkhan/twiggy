export type { User, Restaurant, Dish, Cart, CartItem } from "@/lib/api";
export type ApiList<T> = { items: T[]; total: number; page: number; limit: number };
