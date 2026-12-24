import { Body, Controller, Delete, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { IsInt, IsString, Max, Min } from 'class-validator';
import { AuthedRequest } from '../auth/guards/authed-request.interface';
import { GroupCartService } from './group-cart.service';

class GroupAddDto {
  @IsString() dishId!: string;
  @IsInt() @Min(1) @Max(10) quantity!: number;
}

class CreateGroupDto {
  @IsString() restaurantId!: string;
}

@Controller('group')
@UseGuards(AuthGuard('jwt-access'))
export class GroupCartController {
  constructor(private readonly groupCartService: GroupCartService) {}

  @Post()
  create(@Req() req: AuthedRequest, @Body() dto: CreateGroupDto) {
    return this.groupCartService.create(req.user.userId, dto.restaurantId);
  }

  @Get(':token')
  get(@Req() req: AuthedRequest, @Param('token') token: string) {
    return this.groupCartService.get(token, req.user.userId);
  }

  @Post(':token/items')
  add(@Req() req: AuthedRequest, @Param('token') token: string, @Body() dto: GroupAddDto) {
    return this.groupCartService.addItem(token, req.user.userId, dto.dishId, dto.quantity);
  }

  @Delete(':token/items/:dishId')
  remove(@Req() req: AuthedRequest, @Param('token') token: string, @Param('dishId') dishId: string) {
    return this.groupCartService.removeItem(token, req.user.userId, dishId);
  }

  @Post(':token/lock')
  lock(@Req() req: AuthedRequest, @Param('token') token: string) {
    return this.groupCartService.lock(token, req.user.userId);
  }

  @Post(':token/place')
  place(@Req() req: AuthedRequest, @Param('token') token: string) {
    return this.groupCartService.place(token, req.user.userId);
  }
}
