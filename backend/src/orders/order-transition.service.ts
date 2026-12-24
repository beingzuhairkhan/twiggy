import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Order, OrderDocument, OrderStatus } from './schemas/order.schema';
import { OrderLifecycleService } from './order-lifecycle.service';
import { EventsService } from '../events/events.service';

@Injectable()
export class OrderTransitionService {
  constructor(
    @InjectModel(Order.name) private readonly orderModel: Model<OrderDocument>,
    private readonly lifecycle: OrderLifecycleService,
    private readonly events: EventsService,
  ) {}

  /**
   * Idempotently advances an order. Re-applying the same target status is a
   * no-op (duplicate jobs, worker restarts). Invalid backward transitions
   * throw and are logged by the caller.
   */
  async advanceOrder(orderId: string, targetStatus: OrderStatus): Promise<OrderDocument | null> {
    const order = await this.orderModel.findById(orderId);
    if (!order) return null;
    if (order.status === targetStatus) return order; // already advanced
    if (order.statusHistory.some((entry) => entry.status === targetStatus)) return order;
    this.lifecycle.assertTransition(order.status, targetStatus);

    const updated = await this.orderModel.findOneAndUpdate(
      { _id: orderId, status: order.status },
      {
        $set: { status: targetStatus },
        $push: { statusHistory: { status: targetStatus, timestamp: new Date() } },
      },
      { new: true },
    );
    if (updated) {
      await this.events.emitToUser(String(updated.userId), 'order_status', {
        type: 'order_status',
        orderId: String(updated._id),
        orderNumber: updated.orderNumber,
        status: targetStatus,
      });
    }
    return updated;
  }
}
