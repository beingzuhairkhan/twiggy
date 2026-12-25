export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:3000").replace(/\/$/, "");

export async function pingHealth(signal?: AbortSignal, timeoutMs?: number): Promise<boolean> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timeout = timeoutMs === undefined ? undefined : setTimeout(abort, timeoutMs);
  try {
    const response = await fetch(`${API_URL}/health`, { signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    signal?.removeEventListener("abort", abort);
    if (timeout) clearTimeout(timeout);
  }
}

type TokenPair = { accessToken: string; refreshToken: string };
const ACCESS = "twiggy_access";
const REFRESH = "twiggy_refresh";
const OWNER = "twiggy_session_owner";
const CHAT_PREFIX = "twiggy_current_chat_v1_";
let refreshInFlight: Promise<boolean> | null = null;

export const session = {
  get access() { return typeof window === "undefined" ? null : sessionStorage.getItem(ACCESS); },
  get refresh() { return typeof window === "undefined" ? null : sessionStorage.getItem(REFRESH); },
  get owner() { return typeof window === "undefined" ? null : sessionStorage.getItem(OWNER); },
  save(pair: TokenPair, preserveOwner = false) {
    sessionStorage.setItem(ACCESS, pair.accessToken);
    sessionStorage.setItem(REFRESH, pair.refreshToken);
    document.cookie = `twiggy_session=1; Path=/; Max-Age=2592000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
    if (!preserveOwner) sessionStorage.setItem(OWNER, typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    window.dispatchEvent(new Event("twiggy:auth"));
  },
  clear() {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(CHAT_PREFIX)) sessionStorage.removeItem(key);
    }
    sessionStorage.removeItem(ACCESS);
    sessionStorage.removeItem(REFRESH);
    sessionStorage.removeItem(OWNER);
    document.cookie = `twiggy_session=; Path=/; Max-Age=0; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
    window.dispatchEvent(new Event("twiggy:auth"));
  },
};

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) { super(message); }
}

async function rotate(): Promise<boolean> {
  if (!session.refresh) return false;
  if (!refreshInFlight) {
    refreshInFlight = fetch(`${API_URL}/api/auth/refresh`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refreshToken: session.refresh }),
    }).then(async response => {
      if (!response.ok) return false;
      session.save(await response.json() as TokenPair, true);
      return true;
    }).catch(() => false).finally(() => { refreshInFlight = null; });
  }
  return refreshInFlight;
}

export async function api<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (session.access) headers.set("Authorization", `Bearer ${session.access}`);
  let response: Response;
  try { response = await fetch(`${API_URL}${path}`, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(20000) }); }
  catch (error) { throw new ApiError(error instanceof Error && error.name === "TimeoutError" ? "The request took too long. Please try again." : "Could not reach Twiggy Genie. Check your connection and try again.", 0); }
  if (response.status === 401 && retry && await rotate()) return api<T>(path, init, false);
  const payload = await response.json().catch(() => null) as { message?: string; code?: string; error?: { message?: string; code?: string } } | null;
  if (!response.ok) throw new ApiError(payload?.message ?? payload?.error?.message ?? "Something went wrong. Please try again.", response.status, payload?.code ?? payload?.error?.code);
  return payload as T;
}

export const money = (paise = 0) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(paise / 100);
export const moneyFixed = (paise = 0) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(paise / 100);

export type User = { _id: string; name: string; email: string; phone?: string; address?: string; city?: string; dietaryPreference?: "veg" | "nonveg" | "jain" | "eggetarian"; allergens: string[]; defaultBudget?: number; preferredCuisines: string[]; spicePreference?: number };
export type Restaurant = { id: string; _id?: string; name: string; description?: string; cuisine: string; city: string; address?: string; rating: number; isOpen: boolean; averagePreparationTime: number; deliveryFee: number; minimumOrderAmount: number; hasVegOptions?: boolean; hasJainOptions?: boolean; eta?: { totalMinutes: number; isEstimate: boolean } };
export type Dish = { _id: string; restaurantId: string; name: string; description?: string; price: number; isVeg: boolean; isJainFriendly: boolean; containsEgg: boolean; containsMeat: boolean; containsFish: boolean; spiceLevel: number; allergens: string[]; rating: number; isAvailable: boolean; category?: string; imageUrl?: string };
export type CartItem = { dishId: string; name: string; quantity: number; unitPriceSnapshot: number; itemTotal: number; allergens: string[]; isVeg: boolean; spiceLevel: number; selectedCustomizations?: Record<string, string> };
export type Cart = { _id: string; restaurantId?: string; items: CartItem[]; subtotal: number; deliveryFee: number; tax: number; total: number; version: number } | null;
