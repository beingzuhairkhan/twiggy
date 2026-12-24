import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard('jwt-access') {
  handleRequest<TUser = { userId: string; email: string; role: string }>(
    err: unknown,
    user: TUser | null | undefined,
  ): TUser | undefined {
    return err ? undefined : user ?? undefined;
  }
}
