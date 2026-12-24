import { Injectable, Logger } from '@nestjs/common';
import { MessageEvent } from '@nestjs/common';
import { filter, interval, map, merge, Observable, Subject } from 'rxjs';

export type EventType =
  | 'order.created'
  | 'order.accepted'
  | 'order.preparing'
  | 'order.out_for_delivery'
  | 'order.delivered'
  | 'order.cancelled'
  | 'order_status'
  | 'cart.updated'
  | 'agent.tool.started'
  | 'agent.tool.completed'
  | 'agent.message.delta';

interface OrderEventPayload {
  orderId: string;
  orderNumber: string;
  status: string;
  reason?: string;
  [key: string]: unknown;
}

/**
 * Publishes real-time events. Socket.IO gateway and SSE subscribers both read
 * from this service. Falls back to log-only when no gateway is attached.
 */
@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);
  private gateway: { emitToUser(userId: string, event: string, payload: unknown): void } | null = null;
  private readonly eventStream = new Subject<{
    userId: string;
    event: string;
    payload: OrderEventPayload | Record<string, unknown>;
  }>();

  attachGateway(gateway: { emitToUser(userId: string, event: string, payload: unknown): void }): void {
    this.gateway = gateway;
  }

  emitToUser(userId: string, event: EventType | string, payload: OrderEventPayload | Record<string, unknown>): void {
    this.eventStream.next({ userId, event, payload });
    if (this.gateway) {
      this.gateway.emitToUser(userId, event, payload);
    } else {
      this.logger.debug({ userId, event, payload }, 'event_no_gateway');
    }
  }

  streamForUser(userId: string): Observable<MessageEvent> {
    const userEvents = this.eventStream.pipe(
      filter((event) => event.userId === userId),
      map(({ event, payload }) => ({ type: event, data: payload })),
    );
    const heartbeats = interval(15000).pipe(
      map(() => ({ type: 'heartbeat', data: { timestamp: new Date().toISOString() } })),
    );
    return merge(userEvents, heartbeats);
  }
}
