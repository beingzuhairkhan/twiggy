import { BadRequestException, Controller, Get, Query, Param, NotFoundException, UseGuards, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiParam, ApiTags, ApiOperation } from '@nestjs/swagger';
import { IsOptional, IsString, IsNumber, IsBoolean, IsArray, IsInt, Min, Max, IsIn, MaxLength } from 'class-validator';
import { AuthGuard } from '@nestjs/passport';
import { RestaurantsService } from './restaurants.service';
import { RestaurantsRepository } from './restaurants.repository';
import { AuthedRequest } from '../auth/guards/authed-request.interface';
import { UsersService } from '../users/users.service';
import { RateLimitScope } from '../common/guards/rate-limit.guard';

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
@ApiBearerAuth()
@Controller('restaurants')
@UseGuards(AuthGuard('jwt-access'))
export class RestaurantsController {
  constructor(
    private readonly restaurantsService: RestaurantsService,
    private readonly repository: RestaurantsRepository,
    private readonly usersService: UsersService,
  ) {}

  @Get()
  @RateLimitScope('restaurants.list', 60, 60000)
  async list(@Req() req: AuthedRequest, @Query() query: RestaurantSearchQueryDto) {
    const user = await this.usersService.getProfile(req.user.userId);
    return this.restaurantsService.search(query, {
      dietaryPreference: user.dietaryPreference,
      allergens: user.allergens,
    });
  }

  @Get('search')
  @RateLimitScope('restaurants.search', 60, 60000)
  async search(@Req() req: AuthedRequest, @Query() query: RestaurantSearchQueryDto) {
    const user = await this.usersService.getProfile(req.user.userId);
    return this.restaurantsService.search(query, {
      dietaryPreference: user.dietaryPreference,
      allergens: user.allergens,
    });
  }

  @Get(':id')
  @RateLimitScope('restaurants.detail', 60, 60000)
  @ApiParam({ name: 'id', type: String })
  async getById(@Param('id') id: string, @Query() query: RestaurantSearchQueryDto) {
    return this.restaurantsService.getById(id, this.deliveryLocation(query));
  }

  @Get(':id/menu')
  @RateLimitScope('restaurants.menu', 60, 60000)
  @ApiParam({ name: 'id', type: String })
  async menu(@Req() req: AuthedRequest, @Param('id') id: string, @Query() query: RestaurantMenuQueryDto) {
    const restaurant = await this.restaurantsService.getById(id, this.deliveryLocation(query));
    if (!restaurant) {
      throw new NotFoundException({ code: 'RESTAURANT_NOT_FOUND' });
    }
    const user = await this.usersService.getProfile(req.user.userId);
    const dishes = await this.repository.findDishesForRestaurant(id, {
      category: query.category,
      maxPrice: query.maxPrice,
      vegOnly: query.vegOnly,
    });
    const safeDishes = await this.repository.filterDishesForProfile(dishes, {
      dietaryPreference: user.dietaryPreference,
      allergens: user.allergens,
    });
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    return {
      restaurant,
      dishes: safeDishes.slice((page - 1) * limit, page * limit),
      total: safeDishes.length,
      page,
      limit,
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
