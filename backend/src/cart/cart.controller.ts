import { Body, Controller, Delete, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { IsString, IsInt, Min, Max, IsOptional } from 'class-validator';
import { CartService } from './cart.service';
import { AuthedRequest } from '../auth/guards/authed-request.interface';
import { RateLimitScope } from '../common/guards/rate-limit.guard';

class AddItemDto {
  @IsString() dishId!: string;
  @IsInt() @Min(1) @Max(10) quantity!: number;
  @IsOptional() customizations?: Record<string, string>;
  @IsOptional() @IsInt() @Min(1) expectedVersion?: number;
}

class UpdateItemDto {
  @IsInt() @Min(0) @Max(10) quantity!: number;
  @IsOptional() @IsInt() @Min(1) expectedVersion?: number;
}

@ApiTags('cart')
@ApiBearerAuth()
@Controller('cart')
@RateLimitScope('cart', 120, 60000)
@UseGuards(AuthGuard('jwt-access'))
export class CartController {
  constructor(private readonly cartService: CartService) {}

  @Get()
  async getCart(@Req() req: AuthedRequest) {
    const user = req.user.profile;
    return this.cartService.getCart(req.user.userId, user && {
      dietaryPreference: user.dietaryPreference,
      allergens: user.allergens,
      defaultBudget: user.defaultBudget,
    });
  }

  @Post('items')
  async addItem(@Req() req: AuthedRequest, @Body() dto: AddItemDto) {
    return this.cartService.addItem(req.user.userId, dto.dishId, dto.quantity, dto.customizations, dto.expectedVersion);
  }

  @Patch('items/:dishId')
  @ApiParam({ name: 'dishId', type: String })
  async updateItem(@Req() req: AuthedRequest, @Param('dishId') dishId: string, @Body() dto: UpdateItemDto) {
    return this.cartService.updateItem(req.user.userId, dishId, dto.quantity, dto.expectedVersion);
  }

  @Delete('items/:dishId')
  @ApiParam({ name: 'dishId', type: String })
  async removeItem(@Req() req: AuthedRequest, @Param('dishId') dishId: string) {
    return this.cartService.removeItem(req.user.userId, dishId);
  }

  @Delete()
  async clearCart(@Req() req: AuthedRequest) {
    return this.cartService.clearCart(req.user.userId);
  }
}
