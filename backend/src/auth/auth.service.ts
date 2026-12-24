import {
  Injectable,
  Logger,
  UnauthorizedException,
  ConflictException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { User, UserDocument, UserRole } from '../users/schemas/user.schema';
import { RefreshToken, RefreshTokenDocument } from './schemas/refresh-token.schema';
import { SignupDto, LoginDto, UpdateProfileDto } from './dto/auth.dto';
import { AppConfig } from '../config/configuration';
import { sha256Hex, randomToken } from '../common/utils/crypto';
import { getEnv } from '../config/env.helper';
import { toPaise } from '../common/utils/helpers';

const GENERIC_AUTH_ERROR = 'Invalid email or password.';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export interface AuthUser {
  userId: string;
  email: string;
  role: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(RefreshToken.name) private readonly refreshTokenModel: Model<RefreshTokenDocument>,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  async signup(dto: SignupDto, deviceInfo?: string, ip?: string): Promise<TokenPair> {
    const existing = await this.userModel.findOne({ email: dto.email.toLowerCase() }).lean();
    if (existing) {
      throw new ConflictException({ code: 'VALIDATION_ERROR', message: GENERIC_AUTH_ERROR });
    }
    const passwordHash = await bcrypt.hash(dto.password, 12);
    const user = await this.userModel.create({
      name: dto.name,
      email: dto.email.toLowerCase(),
      passwordHash,
      phone: dto.phone,
      address: dto.address,
      city: dto.city,
      dietaryPreference: dto.dietaryPreference,
      defaultBudget: dto.defaultBudget === undefined ? undefined : toPaise(dto.defaultBudget),
      allergens: dto.allergens ?? [],
      role: UserRole.USER,
      isActive: true,
    });
    return this.issueTokenPair(String(user._id), user.email, user.role, deviceInfo, ip);
  }

  async login(dto: LoginDto, deviceInfo?: string, ip?: string): Promise<TokenPair> {
    const user = await this.userModel.findOne({ email: dto.email.toLowerCase() }).select('+passwordHash');
    if (!user || !user.isActive) {
      throw new UnauthorizedException({ code: 'UNAUTHORIZED', message: GENERIC_AUTH_ERROR });
    }
    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException({ code: 'UNAUTHORIZED', message: GENERIC_AUTH_ERROR });
    }
    return this.issueTokenPair(String(user._id), user.email, user.role, deviceInfo, ip);
  }

  async refresh(refreshToken: string, deviceInfo?: string, ip?: string): Promise<TokenPair> {
    const tokenHash = sha256Hex(refreshToken);
    const stored = await this.refreshTokenModel.findOne({ tokenHash });
    if (!stored) {
      throw new UnauthorizedException({ code: 'TOKEN_INVALID', message: 'Invalid refresh token.' });
    }
    // Reuse detection: a token already used (rotated) or revoked means the family is compromised.
    if (stored.used || stored.revoked) {
      await this.revokeTokenFamily(stored.familyId);
      this.logger.warn(`Refresh token reuse detected for family ${stored.familyId}; family revoked`);
      throw new UnauthorizedException({ code: 'TOKEN_REUSE_DETECTED', message: 'Session revoked due to token reuse.' });
    }
    if (stored.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException({ code: 'TOKEN_EXPIRED', message: 'Refresh token expired.' });
    }
    const user = await this.userModel.findById(stored.userId);
    if (!user || !user.isActive) {
      throw new UnauthorizedException({ code: 'TOKEN_INVALID', message: 'Invalid session.' });
    }

    stored.used = true;
    await stored.save();
    return this.issueTokenPair(String(user._id), user.email, user.role, deviceInfo, ip, stored.familyId);
  }

  async logout(refreshToken: string | undefined, userId?: string): Promise<void> {
    if (refreshToken) {
      const tokenHash = sha256Hex(refreshToken);
      await this.refreshTokenModel.updateOne(
        { tokenHash, userId },
        { revoked: true, revokedAt: new Date() },
      );
    }
  }

  async revokeAllSessions(userId: string): Promise<void> {
    await this.refreshTokenModel.updateMany({ userId }, { revoked: true, revokedAt: new Date() });
  }

  private async revokeTokenFamily(familyId: string): Promise<void> {
    await this.refreshTokenModel.updateMany({ familyId }, { revoked: true, revokedAt: new Date() });
  }

  async issueTokenPairForUser(user: UserDocument): Promise<TokenPair> {
    return this.issueTokenPair(String(user._id), user.email, user.role);
  }

  private async issueTokenPair(
    userId: string,
    email: string,
    role: string,
    deviceInfo?: string,
    ip?: string,
    existingFamilyId?: string,
  ): Promise<TokenPair> {
    const accessSecret = getEnv(this.config, 'JWT_ACCESS_SECRET');
    const accessExpiresIn = getEnv(this.config, 'JWT_ACCESS_EXPIRES_IN', '15m');
    const refreshExpiresIn = getEnv(this.config, 'JWT_REFRESH_EXPIRES_IN', '30d');
    const issuer = getEnv(this.config, 'JWT_ISSUER', 'twiggy-genie');
    const audience = getEnv(this.config, 'JWT_AUDIENCE', 'twiggy-clients');
    const accessToken = this.jwtService.sign(
      { sub: userId, email, role },
      {
        secret: accessSecret,
        expiresIn: accessExpiresIn,
        issuer,
        audience,
      },
    );
    const refreshToken = randomToken(48);
    const familyId = existingFamilyId ?? randomToken(16);
    const refreshTtlMs = this.parseExpiryToMs(refreshExpiresIn);
    await this.refreshTokenModel.create({
      userId,
      tokenHash: sha256Hex(refreshToken),
      familyId,
      deviceInfo,
      ipAddress: ip,
      expiresAt: new Date(Date.now() + refreshTtlMs),
    });
    return { accessToken, refreshToken };
  }

  private parseExpiryToMs(expiry: string): number {
    const match = /^(\d+)([smhd])$/.exec(expiry);
    if (!match) return 30 * 24 * 3600 * 1000;
    const n = Number(match[1]);
    const unitMs = { s: 1000, m: 60000, h: 3600000, d: 86400000 }[match[2]] ?? 86400000;
    return n * unitMs;
  }

  async verifyAccessToken(token: string): Promise<AuthUser> {
    try {
      const payload = this.jwtService.verify(token, {
        secret: getEnv(this.config, 'JWT_ACCESS_SECRET'),
        issuer: getEnv(this.config, 'JWT_ISSUER', 'twiggy-genie'),
        audience: getEnv(this.config, 'JWT_AUDIENCE', 'twiggy-clients'),
      }) as { sub: string; email: string; role: string };
      if (!payload.sub) throw new Error('missing sub');
      return { userId: payload.sub, email: payload.email, role: payload.role };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'invalid';
      if (msg.includes('expired')) {
        throw new UnauthorizedException({ code: 'TOKEN_EXPIRED', message: 'Access token expired.' });
      }
      throw new UnauthorizedException({ code: 'TOKEN_INVALID', message: 'Invalid access token.' });
    }
  }
}
