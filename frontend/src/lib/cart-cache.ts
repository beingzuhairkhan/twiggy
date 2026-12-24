import type { QueryClient } from "@tanstack/react-query";
import { CART_QUERY_KEY } from "@/hooks/use-cart";
import type { Cart, CartItem, Dish } from "@/lib/api";
import { useCartStore } from "@/stores/cart.store";

const reprice = (items: CartItem[], deliveryFee: number) => {
  const subtotal = items.reduce((sum, item) => sum + item.itemTotal, 0);
  const tax = Math.floor(subtotal * 0.05);
  return { subtotal, deliveryFee, tax, total: subtotal + deliveryFee + tax };
};

export function writeCart(client: QueryClient, cart: Cart) {
  client.setQueryData(CART_QUERY_KEY, cart);
  useCartStore.getState().setCart(cart);
}

export function addDishOptimistically(
  cart: Cart,
  dish: Pick<Dish, "_id" | "name" | "price" | "allergens" | "isVeg" | "spiceLevel">,
  quantity: number,
  restaurantId: string,
  deliveryFee: number,
): Cart {
  if (cart?.items.length && cart.restaurantId !== restaurantId) return cart;
  const existing = cart?.items.find(item => item.dishId === dish._id);
  const items = existing
    ? (cart?.items ?? []).map(item => item.dishId === dish._id
      ? { ...item, quantity: item.quantity + quantity, itemTotal: (item.quantity + quantity) * item.unitPriceSnapshot }
      : item)
    : [...(cart?.items ?? []), {
      dishId: dish._id,
      name: dish.name,
      quantity,
      unitPriceSnapshot: dish.price,
      itemTotal: quantity * dish.price,
      allergens: dish.allergens ?? [],
      isVeg: dish.isVeg,
      spiceLevel: dish.spiceLevel,
    }];
  return {
    _id: cart?._id ?? "optimistic",
    restaurantId,
    items,
    version: cart?.version ?? 0,
    ...reprice(items, deliveryFee),
  };
}

export function updateDishQuantityOptimistically(cart: Cart, dishId: string, quantity: number): Cart {
  if (!cart) return cart;
  const items = quantity <= 0
    ? cart.items.filter(item => item.dishId !== dishId)
    : cart.items.map(item => item.dishId === dishId
      ? { ...item, quantity, itemTotal: quantity * item.unitPriceSnapshot }
      : item);
  return {
    ...cart,
    restaurantId: items.length ? cart.restaurantId : undefined,
    items,
    ...reprice(items, cart.deliveryFee),
  };
}
