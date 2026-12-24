import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { IsInt, IsString, Max, Min } from 'class-validator';
import { AuthedRequest } from '../auth/guards/authed-request.interface';
import { GroupCartService } from './group-cart.service';

class GroupAddDto {
  @IsString() dishId!: string;
  @IsInt() @Min(1) @Max(10) quantity!: number;
}

@Controller('group-carts')
@UseGuards(AuthGuard('jwt-access'))
export class GroupCartController {
  constructor(private readonly groupCartService: GroupCartService) {}

  @Post()
  create(@Req() req: AuthedRequest) {
    return this.groupCartService.create(req.user.userId);
  }

  @Get(':token')
  get(@Req() req: AuthedRequest, @Param('token') token: string) {
    return this.groupCartService.get(token, req.user.userId);
  }

  @Post(':token/items')
  add(@Req() req: AuthedRequest, @Param('token') token: string, @Body() dto: GroupAddDto) {
    return this.groupCartService.addItem(token, req.user.userId, dto.dishId, dto.quantity);
  }
}
