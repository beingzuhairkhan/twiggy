import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { IsOptional, IsString, IsIn } from 'class-validator';
import { OptionalJwtAuthGuard } from '../auth/guards/optional-jwt-auth.guard';
import { AuthedRequest } from '../auth/guards/authed-request.interface';
import { UsersService } from '../users/users.service';
import { RestaurantsService } from './restaurants.service';

class SuggestionsQuery {
  @IsOptional() @IsString() city?: string;
  @IsOptional() @IsString() mockTime?: string;
  @IsOptional() @IsIn(['rain', 'hot', 'cold', 'clear']) mockWeather?: 'rain' | 'hot' | 'cold' | 'clear';
}

@Controller('suggestions')
@UseGuards(OptionalJwtAuthGuard)
export class SuggestionsController {
  constructor(
    private readonly restaurantsService: RestaurantsService,
    private readonly usersService: UsersService,
  ) {}

  @Get()
  async get(
    @Req() req: Request & { user?: AuthedRequest['user'] },
    @Query() query: SuggestionsQuery,
  ) {
    let profile: { dietaryPreference?: string; allergens?: string[]; city?: string; defaultBudget?: number } | undefined;
    if (req.user) {
      const user = req.user.profile ?? await this.usersService.getProfile(req.user.userId);
      profile = {
        dietaryPreference: user.dietaryPreference,
        allergens: user.allergens,
        city: query.city || user.city,
        defaultBudget: user.defaultBudget,
      };
    } else {
      profile = { city: query.city };
    }
    const allowMock = process.env.NODE_ENV !== 'production';
    return this.restaurantsService.getSuggestions(
      profile,
      undefined,
      allowMock ? query.mockTime : undefined,
      allowMock ? query.mockWeather : undefined,
    );
  }
}
