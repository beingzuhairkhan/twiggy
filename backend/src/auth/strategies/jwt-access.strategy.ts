import { ExtractJwt, Strategy as PassportJwtStrategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UsersService } from '../../users/users.service';
import type { UserDocument } from '../../users/schemas/user.schema';
import { getEnv } from '../../config/env.helper';

export interface AccessJwtPayload {
  sub: string;
  email: string;
  role: string;
  iss?: string;
  aud?: string | string[];
  exp?: number;
}

type ValidatedAccessUser = { userId: string; email: string; role: string; profile: UserDocument };

@Injectable()
export class JwtAccessStrategy extends PassportStrategy(PassportJwtStrategy, 'jwt-access') {
  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    private readonly usersService: UsersService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: getEnv(configService, 'JWT_ACCESS_SECRET'),
      issuer: getEnv(configService, 'JWT_ISSUER', 'twiggy-genie'),
      audience: getEnv(configService, 'JWT_AUDIENCE', 'twiggy-clients'),
    });
  }

  async validate(payload: AccessJwtPayload): Promise<ValidatedAccessUser> {
    if (!payload.sub) {
      throw new UnauthorizedException({ code: 'TOKEN_INVALID' });
    }
    const user = await this.usersService.findActiveById(payload.sub);
    if (!user) {
      throw new UnauthorizedException({ code: 'TOKEN_INVALID', message: 'User no longer active' });
    }
    return { userId: payload.sub, email: payload.email, role: payload.role, profile: user };
  }
}
