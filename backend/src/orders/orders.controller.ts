import { Controller, Get, Param, Post, Query, Body, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiTags, ApiOperation } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { IsString, MinLength, MaxLength, IsOptional, IsInt, Min, IsBoolean } from 'class-validator';
import { OrdersService } from './orders.service';
import { AuthedRequest } from '../auth/guards/authed-request.interface';
import { RateLimitScope } from '../common/guards/rate-limit.guard';

class CancelOrderDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

class PlaceOrderRestDto {
  @IsString()
  confirmationId!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotencyKey!: string;

  @IsOptional()
  @IsBoolean()
  explicitHighValueConfirmation?: boolean;
}

class ListOrdersQuery {
  @IsOptional() @IsInt() @Min(1) page?: number;
  @IsOptional() @IsInt() @Min(1) limit?: number;
}

@ApiTags('orders')
@ApiBearerAuth()
@Controller('orders')
@UseGuards(AuthGuard('jwt-access'))
@RateLimitScope('orders', 60, 60000)
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Get()
  async list(@Req() req: AuthedRequest, @Query() query: ListOrdersQuery) {
    return this.ordersService.listOrders(req.user.userId, query.page ?? 1, query.limit ?? 20);
  }

  @Get('usual')
  async usual(@Req() req: AuthedRequest) {
    return this.ordersService.getUsualOrder(req.user.userId);
  }

  @Get(':id')
  @ApiParam({ name: 'id', type: String })
  async get(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.ordersService.getOrder(req.user.userId, id);
  }

  @Get(':id/tracking')
  @ApiParam({ name: 'id', type: String })
  async tracking(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.ordersService.getTracking(req.user.userId, id);
  }

  @Post(':id/cancel')
  @ApiParam({ name: 'id', type: String })
  async cancel(@Req() req: AuthedRequest, @Param('id') id: string, @Body() dto: CancelOrderDto) {
    return this.ordersService.cancelOrder(req.user.userId, id, dto.reason);
  }

  @Post()
  async placeOrder(@Req() req: AuthedRequest, @Body() dto: PlaceOrderRestDto) {
    const order = await this.ordersService.placeOrderFromConfirmation({
      userId: req.user.userId,
      confirmationId: dto.confirmationId,
      idempotencyKey: dto.idempotencyKey,
      explicitHighValueConfirmation: dto.explicitHighValueConfirmation,
    });
    return {
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      total: order.total,
      status: order.status,
    };
  }
}
