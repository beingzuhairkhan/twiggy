import { Controller, Get, Patch, Put, Body, UseGuards, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { UsersService } from './users.service';
import { UpdateProfileDto } from '../auth/dto/auth.dto';
import { AuthedRequest } from '../auth/guards/authed-request.interface';
import { DietaryPreference } from './schemas/user.schema';
import { RateLimitScope } from '../common/guards/rate-limit.guard';
import { IsBoolean, IsIn, IsMongoId } from 'class-validator';

class FavoriteDto {
  @IsIn(['restaurant', 'dish']) kind!: 'restaurant' | 'dish';
  @IsMongoId() id!: string;
  @IsBoolean() saved!: boolean;
}

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
@UseGuards(AuthGuard('jwt-access'))
@RateLimitScope('users.profile', 60, 60000)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('profile')
  async getProfile(@Req() req: AuthedRequest) {
    return req.user.profile ?? this.usersService.getProfile(req.user.userId);
  }

  @Patch('profile')
  async updateProfile(@Req() req: AuthedRequest, @Body() dto: UpdateProfileDto) {
    const patch: Record<string, unknown> = { ...dto };
    if (dto.dietaryPreference) {
      patch.dietaryPreference = dto.dietaryPreference as DietaryPreference;
    }
    return this.usersService.updateProfile(req.user.userId, patch);
  }

  @Get('favorites')
  async getFavorites(@Req() req: AuthedRequest) {
    const user = req.user.profile;
    return user
      ? { restaurantIds: user.favoriteRestaurantIds ?? [], dishIds: user.favoriteDishIds ?? [] }
      : this.usersService.getFavorites(req.user.userId);
  }

  @Put('favorites')
  async setFavorite(@Req() req: AuthedRequest, @Body() dto: FavoriteDto) {
    return this.usersService.setFavorite(req.user.userId, dto.kind, dto.id, dto.saved);
  }
}
