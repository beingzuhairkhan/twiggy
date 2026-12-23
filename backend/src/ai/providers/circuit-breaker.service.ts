import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../config/configuration';

export interface CircuitState {
  state: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  failures: number;
  lastFailureAt?: number;
  openedAt?: number;
  halfOpenAttempts: number;
}

/**
 * Per-provider circuit breaker: CLOSED (normal), OPEN (failing, block calls),
 * HALF_OPEN (probe with limited attempts).
 */
@Injectable()
export class CircuitBreakerService {
  private readonly logger = new Logger(CircuitBreakerService.name);
  private readonly circuits = new Map<string, CircuitState>();
  private readonly failureThreshold = 5;
  private readonly openDurationMs = 30000;
  private readonly halfOpenMaxAttempts = 3;

  getState(provider: string): CircuitState {
    return (
      this.circuits.get(provider) ?? { state: 'CLOSED', failures: 0, halfOpenAttempts: 0 }
    );
  }

  canAttempt(provider: string): boolean {
    const c = this.getState(provider);
    if (c.state === 'CLOSED') return true;
    if (c.state === 'OPEN') {
      if (c.openedAt && Date.now() - c.openedAt >= this.openDurationMs) {
        this.circuits.set(provider, { state: 'HALF_OPEN', failures: c.failures, halfOpenAttempts: 0 });
        return true;
      }
      return false;
    }
    return c.halfOpenAttempts < this.halfOpenMaxAttempts;
  }

  recordSuccess(provider: string): void {
    this.circuits.set(provider, { state: 'CLOSED', failures: 0, halfOpenAttempts: 0 });
  }

  recordFailure(provider: string): void {
    const c = this.getState(provider);
    const failures = c.failures + 1;
    if (c.state === 'HALF_OPEN' || failures >= this.failureThreshold) {
      this.logger.warn(`Circuit OPEN for provider ${provider} after ${failures} failures`);
      this.circuits.set(provider, { state: 'OPEN', failures, openedAt: Date.now(), halfOpenAttempts: 0 });
      return;
    }
    this.circuits.set(provider, { ...c, failures });
  }

  recordHalfOpenAttempt(provider: string): void {
    const c = this.getState(provider);
    if (c.state === 'HALF_OPEN') {
      this.circuits.set(provider, { ...c, halfOpenAttempts: c.halfOpenAttempts + 1 });
    }
  }
}
