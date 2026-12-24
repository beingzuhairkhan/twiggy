import { describe, expect, it } from "vitest";
import type { Cart, Dish } from "@/lib/api";
import { addDishOptimistically, updateDishQuantityOptimistically } from "./cart-cache";

const dish: Dish = {
  _id: "dish-1", restaurantId: "restaurant-1", name: "Veg pulao", description: "", price: 10000,
  isVeg: true, isJainFriendly: false, containsEgg: false, containsMeat: false, containsFish: false,
  spiceLevel: 1, allergens: [], rating: 4, isAvailable: true,
};
const cart: Cart = {
  _id: "cart-1", restaurantId: "restaurant-1", items: [{
    dishId: dish._id, name: dish.name, quantity: 1, unitPriceSnapshot: dish.price, itemTotal: dish.price,
    allergens: [], isVeg: true, spiceLevel: 1,
  }], subtotal: 10000, deliveryFee: 500, tax: 500, total: 11000, version: 2,
};

describe("optimistic cart calculations", () => {
  it("immediately adds and prices a dish using the backend's paise and tax rules", () => {
    const next = addDishOptimistically(cart, dish, 1, "restaurant-1", 500);
    expect(next?.items[0].quantity).toBe(2);
    expect(next?.subtotal).toBe(20000);
    expect(next?.tax).toBe(1000);
    expect(next?.total).toBe(21500);
  });

  it("does not show a cross-restaurant add before the API rejects it", () => {
    expect(addDishOptimistically(cart, dish, 1, "restaurant-2", 0)).toBe(cart);
  });

  it("removes the final unit and recomputes delivery and tax", () => {
    const next = updateDishQuantityOptimistically(cart, dish._id, 0);
    expect(next?.items).toEqual([]);
    expect(next?.restaurantId).toBeUndefined();
    expect(next?.total).toBe(500);
  });
});
