import { OptionalJwtAuthGuard } from '../../src/auth/guards/optional-jwt-auth.guard';

describe('OptionalJwtAuthGuard', () => {
  const guard = Object.create(OptionalJwtAuthGuard.prototype) as OptionalJwtAuthGuard;

  it('allows public browsing when credentials are absent', () => {
    expect(guard.handleRequest(null, undefined)).toBeUndefined();
  });

  it('allows public browsing when an expired or invalid optional token fails', () => {
    expect(guard.handleRequest(new Error('Unauthorized'), undefined)).toBeUndefined();
  });

  it('preserves the authenticated user when a valid token is supplied', () => {
    const user = { userId: 'user-1', email: 'user@example.com', role: 'customer' };
    expect(guard.handleRequest(null, user)).toBe(user);
  });
});
