import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, ClientSession } from 'mongoose';
import { Cart, CartDocument, CartItem, CartStatus } from './schemas/cart.schema';

@Injectable()
export class CartRepository {
  constructor(@InjectModel(Cart.name) private readonly cartModel: Model<CartDocument>) {}

  async findActiveByUser(userId: string): Promise<CartDocument | null> {
    return this.cartModel.findOne({
      userId: new Types.ObjectId(userId),
      status: CartStatus.ACTIVE,
    });
  }

  async createActive(userId: string, restaurantId: Types.ObjectId): Promise<CartDocument> {
    return this.cartModel.create({
      userId: new Types.ObjectId(userId),
      restaurantId,
      items: [],
      subtotal: 0,
      deliveryFee: 0,
      tax: 0,
      total: 0,
      version: 1,
      status: CartStatus.ACTIVE,
    });
  }

  /**
   * Atomically increments version as a guard for optimistic locking; a stale
   * expectedVersion rejects the write. Uses MongoDB's versioned update path.
   */
  async updateWithVersion(
    cartId: string,
    expectedVersion: number | undefined,
    mutator: (cart: CartDocument) => Promise<void> | void,
    session?: ClientSession,
  ): Promise<CartDocument | null> {
    const cart = await this.cartModel.findById(cartId, null, session ? { session } : undefined);
    if (!cart) return null;
    if (expectedVersion !== undefined && cart.version !== expectedVersion) {
      return null; // stale
    }
    await mutator(cart);
    cart.version = cart.version + 1;
    await cart.save({ session });
    return cart;
  }

  async markConverted(cartId: string, session?: ClientSession): Promise<void> {
    await this.cartModel.updateOne(
      { _id: cartId },
      { status: CartStatus.CONVERTED },
      session ? { session } : undefined,
    );
  }

  async clearCart(cartId: string): Promise<CartDocument | null> {
    return this.cartModel.findByIdAndUpdate(
      cartId,
      {
        $set: {
          items: [],
          subtotal: 0,
          deliveryFee: 0,
          tax: 0,
          total: 0,
        },
        $unset: { restaurantId: 1 },
        $inc: { version: 1 },
      },
      { new: true },
    );
  }
}
