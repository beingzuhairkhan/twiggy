import { Body, Controller, Get, HttpCode, Post, Req, UseGuards, Logger } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { AuthService } from './auth.service';
import { SignupDto, LoginDto, RefreshDto, LogoutDto } from './dto/auth.dto';
import { AuthedRequest } from './guards/authed-request.interface';
import { UsersService } from '../users/users.service';
import { JwtAccessStrategy } from './strategies/jwt-access.strategy';
import { RateLimitScope } from '../common/guards/rate-limit.guard';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly authService: AuthService,
    private readonly usersService: UsersService,
  ) {}

  @Post('signup')
  @RateLimitScope('auth.signup', 5, 60000)
  @HttpCode(201)
  @ApiOperation({ summary: 'Create account and receive access + refresh tokens' })
  async signup(@Req() req: AuthedRequest, @Body() dto: SignupDto) {
    const deviceInfo = req.headers['user-agent'];
    const ip = req.ip;
    const tokens = await this.authService.signup(dto, deviceInfo, ip);
    return tokens;
  }

  @Post('login')
  @RateLimitScope('auth.login', 10, 60000)
  @HttpCode(200)
  async login(@Req() req: AuthedRequest, @Body() dto: LoginDto) {
    const deviceInfo = req.headers['user-agent'];
    const ip = req.ip;
    return this.authService.login(dto, deviceInfo, ip);
  }

  @Post('refresh')
  @RateLimitScope('auth.refresh', 30, 60000)
  @HttpCode(200)
  async refresh(@Body() dto: RefreshDto) {
    return this.authService.refresh(dto.refreshToken);
  }

  @Post('logout')
  @RateLimitScope('auth.logout', 30, 60000)
  @HttpCode(200)
  @ApiBearerAuth()
  @ApiBody({ type: LogoutDto })
  @UseGuards(AuthGuard('jwt-access'))
  async logout(@Req() req: AuthedRequest, @Body() body: LogoutDto) {
    await this.authService.logout(body?.refreshToken, req.user.userId);
    return { success: true };
  }

  @Get('me')
  @RateLimitScope('auth.me', 60, 60000)
  @ApiBearerAuth()
  @UseGuards(AuthGuard('jwt-access'))
  async me(@Req() req: AuthedRequest) {
    return req.user.profile ?? this.usersService.getProfile(req.user.userId);
  }
}
