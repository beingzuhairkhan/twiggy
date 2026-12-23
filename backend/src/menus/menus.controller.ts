import { Controller, Get, Param, UseGuards, NotFoundException, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { MenusService } from './menus.service';
import { RateLimitScope } from '../common/guards/rate-limit.guard';
import { AuthedRequest } from '../auth/guards/authed-request.interface';
import { UsersService } from '../users/users.service';

@ApiTags('menus')
@ApiBearerAuth()
@Controller()
@UseGuards(AuthGuard('jwt-access'))
export class MenusController {
  constructor(
    private readonly menusService: MenusService,
    private readonly usersService: UsersService,
  ) {}

  @Get('dishes/:id')
  @RateLimitScope('menus.dish', 60, 60000)
  @ApiParam({ name: 'id', type: String })
  async getDish(@Req() req: AuthedRequest, @Param('id') id: string) {
    const user = req.user.profile ?? await this.usersService.getProfile(req.user.userId);
    const dish = await this.menusService.getDishById(id, {
      dietaryPreference: user.dietaryPreference,
      allergens: user.allergens,
    });
    if (!dish) {
      throw new NotFoundException({ code: 'DISH_NOT_FOUND', message: 'Dish not found.' });
    }
    return dish;
  }
}
