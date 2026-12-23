import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayInit,
  OnGatewayConnection,
  OnGatewayDisconnect,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Injectable, Logger } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import { AuthService } from '../auth/auth.service';
import { OrdersService } from '../orders/orders.service';
import { EventsService } from './events.service';

@WebSocketGateway({ namespace: '/events', cors: { origin: '*' } })
@Injectable()
export class EventsGateway implements OnGatewayInit<Server>, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(EventsGateway.name);

  constructor(
    private readonly authService: AuthService,
    private readonly ordersService: OrdersService,
    private readonly eventsService: EventsService,
  ) {}

  afterInit(server: Server): void {
    this.server = server;
    this.eventsService.attachGateway(this);
  }

  async handleConnection(client: Socket): Promise<void> {
    const token = (client.handshake.auth?.token as string) ||
      (client.handshake.headers.authorization ?? '').replace('Bearer ', '');
    if (!token) {
      client.emit('error', { code: 'UNAUTHORIZED', message: 'Missing token' });
      client.disconnect();
      return;
    }
    try {
      const user = await this.authService.verifyAccessToken(token);
      (client.data as { userId?: string }).userId = user.userId;
      await client.join(`user:${user.userId}`);
    } catch {
      client.emit('error', { code: 'TOKEN_INVALID', message: 'Invalid or expired token' });
      client.disconnect();
    }
  }

  handleDisconnect(client: Socket): void {
    this.logger.debug(`Socket disconnected: ${client.id}`);
  }

  /**
   * Clients subscribe per order; ownership verified before joining the room.
   * Reconnection-safe: clients re-subscribe on reconnect and retrieve missed
   * status history via the REST tracking endpoint.
   */
  @SubscribeMessage('subscribe:order')
  async handleSubscribeOrder(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { orderId: string },
  ): Promise<{ ok: boolean; error?: string }> {
    const userId = (client.data as { userId?: string }).userId;
    if (!userId) return { ok: false, error: 'UNAUTHORIZED' };
    if (!data?.orderId) return { ok: false, error: 'VALIDATION_ERROR' };
    try {
      const order = await this.ordersService.getOrder(userId, data.orderId);
      await client.join(`order:${order.orderNumber}`);
      return { ok: true };
    } catch {
      return { ok: false, error: 'FORBIDDEN' };
    }
  }

  emitToUser(userId: string, event: string, payload: unknown): void {
    this.server?.to(`user:${userId}`).emit(event, payload);
  }
}
