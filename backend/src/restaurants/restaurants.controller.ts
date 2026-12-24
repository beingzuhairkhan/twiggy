import { BadRequestException, Controller, Get, Query, Param, UseGuards, Req } from '@nestjs/common';
import { ApiParam, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, IsNumber, IsBoolean, IsArray, IsInt, Min, Max, IsIn, MaxLength } from 'class-validator';
import { Request } from 'express';
import { RestaurantsService } from './restaurants.service';
import { AuthedRequest } from '../auth/guards/authed-request.interface';
import { UsersService } from '../users/users.service';
import { RateLimitScope } from '../common/guards/rate-limit.guard';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard';

export class RestaurantSearchQueryDto {
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() cuisine?: string;
  @IsOptional() @IsBoolean() vegOnly?: boolean;
  @IsOptional() @IsNumber() @Min(0) @Max(5) minRating?: number;
  @IsOptional() @IsInt() @Min(0) maxPrice?: number;
  @IsOptional() @IsBoolean() jainFriendly?: boolean;
  @IsOptional() @IsNumber() @Min(0) @Max(3) maxSpiceLevel?: number;
  @IsOptional() @IsArray() excludeAllergens?: string[];
  @IsOptional() @IsNumber() @Min(0) maxEtaMinutes?: number;
  @IsOptional() @IsBoolean() openOnly?: boolean;
  @IsOptional() @IsNumber() @Min(1) page?: number;
  @IsOptional() @IsNumber() @Min(1) @Max(50) limit?: number;
  @IsOptional() @IsNumber() @Min(-90) @Max(90) deliveryLat?: number;
  @IsOptional() @IsNumber() @Min(-180) @Max(180) deliveryLng?: number;
  @IsOptional() @IsString() @MaxLength(160) q?: string;
  @IsOptional() @IsIn(['rating', 'deliveryFee', 'name', 'eta']) sortBy?: 'rating' | 'deliveryFee' | 'name' | 'eta';
}

export class RestaurantMenuQueryDto extends RestaurantSearchQueryDto {
  @IsOptional() @IsString() category?: string;
}

@ApiTags('restaurants')
@Controller('restaurants')
@UseGuards(OptionalJwtAuthGuard)
export class RestaurantsController {
  constructor(
    private readonly restaurantsService: RestaurantsService,
    private readonly usersService: UsersService,
  ) {}

  @Get()
  @RateLimitScope('restaurants.list', 60, 60000)
  async list(@Req() req: Request & { user?: AuthedRequest['user'] }, @Query() query: RestaurantSearchQueryDto) {
    return this.restaurantsService.search(query, await this.profileOf(req));
  }

  @Get('search')
  @RateLimitScope('restaurants.search', 60, 60000)
  async search(@Req() req: Request & { user?: AuthedRequest['user'] }, @Query() query: RestaurantSearchQueryDto) {
    return this.restaurantsService.search(query, await this.profileOf(req));
  }

  @Get('categories')
  @RateLimitScope('restaurants.categories', 60, 60000)
  async categories() {
    return this.restaurantsService.getCategories();
  }

  @Get('discover')
  @RateLimitScope('restaurants.discover', 30, 60000)
  async discover(@Req() req: Request & { user?: AuthedRequest['user'] }) {
    return this.restaurantsService.getDiscover(await this.profileOf(req));
  }

  @Get('suggestions')
  @RateLimitScope('restaurants.suggestions', 30, 60000)
  async suggestions(
    @Req() req: Request & { user?: AuthedRequest['user'] },
    @Query() query: RestaurantSearchQueryDto,
  ) {
    return this.restaurantsService.getSuggestions(
      await this.profileOf(req),
      this.deliveryLocation(query),
    );
  }

  @Get(':id')
  @RateLimitScope('restaurants.detail', 60, 60000)
  @ApiParam({ name: 'id', type: String })
  async getById(@Param('id') id: string, @Query() query: RestaurantSearchQueryDto) {
    return this.restaurantsService.getById(id, this.deliveryLocation(query));
  }

  @Get(':id/menu/categories')
  @RateLimitScope('restaurants.menu.categories', 60, 60000)
  @ApiParam({ name: 'id', type: String })
  async menuCategories(@Req() req: Request & { user?: AuthedRequest['user'] }, @Param('id') id: string) {
    return this.restaurantsService.getMenuCategories(id, await this.profileOf(req) ?? {});
  }

  @Get(':id/menu')
  @RateLimitScope('restaurants.menu', 60, 60000)
  @ApiParam({ name: 'id', type: String })
  async menu(
    @Req() req: Request & { user?: AuthedRequest['user'] },
    @Param('id') id: string,
    @Query() query: RestaurantMenuQueryDto,
  ) {
    return this.restaurantsService.getMenu(id, query, await this.profileOf(req) ?? {});
  }

  private async profileOf(req: Request & { user?: AuthedRequest['user'] }) {
    if (!req.user) return undefined;
    const user = req.user.profile ?? await this.usersService.getProfile(req.user.userId);
    return {
      dietaryPreference: user.dietaryPreference,
      allergens: user.allergens,
      city: user.city,
      defaultBudget: user.defaultBudget,
    };
  }

  private deliveryLocation(query: { deliveryLat?: number; deliveryLng?: number }) {
    const { deliveryLat, deliveryLng } = query;
    if (deliveryLat === undefined && deliveryLng === undefined) return undefined;
    if (deliveryLat === undefined || deliveryLng === undefined) {
      throw new BadRequestException({ code: 'DELIVERY_LOCATION_INVALID', message: 'Both deliveryLat and deliveryLng are required.' });
    }
    return { type: 'Point' as const, coordinates: [deliveryLng, deliveryLat] as [number, number] };
  }
}
