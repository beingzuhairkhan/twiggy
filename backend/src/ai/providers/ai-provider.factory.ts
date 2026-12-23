import { Injectable, Logger } from '@nestjs/common';
import { AiProvider, AiCompletionRequest, AiCompletionResult, AiProviderError } from './ai-provider.interface';
import { GroqProvider } from './groq.provider';
import { GeminiProvider } from './gemini.provider';
import { CircuitBreakerService } from './circuit-breaker.service';

export interface ProviderAttempt {
  provider: string;
  success: boolean;
  latencyMs: number;
  errorKind?: string;
}

/**
 * Factory with primary/secondary fallback, circuit breaking, and cost tracking.
 * Fallback only on transient/rate_limited failures - never on permanent ones.
 */
@Injectable()
export class AiProviderFactory {
  private readonly maxAttempts = 3;
  private readonly logger = new Logger(AiProviderFactory.name);
  private readonly costTracker: { provider: string; model: string; inputTokens: number; outputTokens: number; estimatedCost: number; latencyMs: number; success: boolean }[] = [];
  // Configurable per-1M-token pricing (USD); update as providers change.
  private readonly pricing: Record<string, { input: number; output: number }> = {
    groq: { input: 0.59, output: 0.79 },
    gemini: { input: 0.1, output: 0.4 },
  };

  constructor(
    private readonly groq: GroqProvider,
    private readonly gemini: GeminiProvider,
    private readonly circuitBreaker: CircuitBreakerService,
  ) {}

  private chain(): AiProvider[] {
    return [this.groq, this.gemini].filter((p) => p.isConfigured());
  }

  hasConfiguredProvider(): boolean {
    return this.chain().length > 0;
  }

  async complete(request: AiCompletionRequest): Promise<AiCompletionResult> {
    const providers = this.chain();
    if (providers.length === 0) {
      throw new AiProviderError('permanent', 'none', 'No AI providers configured (set GROQ_API_KEY or GEMINI_API_KEY)');
    }
    const errors: Error[] = [];
    for (const provider of providers) {
      if (!this.circuitBreaker.canAttempt(provider.name)) {
        this.logger.warn(`Circuit OPEN for ${provider.name}; skipping`);
        errors.push(new AiProviderError('transient', provider.name, 'Circuit open'));
        continue;
      }
      try {
        this.circuitBreaker.recordHalfOpenAttempt(provider.name);
        const result = await this.completeWithRetry(provider, request);
        this.circuitBreaker.recordSuccess(provider.name);
        this.trackCost(provider.name, result);
        return result;
      } catch (err) {
        const e = err instanceof AiProviderError ? err : new AiProviderError('transient', provider.name, String(err));
        errors.push(e);
        if (e.kind === 'permanent') {
          this.logger.error(`Permanent provider error on ${provider.name}: ${e.message}`);
          // Do not fallback on permanent errors - surface immediately.
          throw e;
        }
        this.circuitBreaker.recordFailure(provider.name);
        this.logger.warn(`Provider ${provider.name} failed (${e.kind}); falling back: ${e.message}`);
      }
    }
    throw errors[errors.length - 1] ?? new AiProviderError('transient', 'none', 'All providers failed');
  }

  private async completeWithRetry(provider: AiProvider, request: AiCompletionRequest): Promise<AiCompletionResult> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await provider.complete(request);
      } catch (error) {
        const providerError = error instanceof AiProviderError
          ? error
          : new AiProviderError('transient', provider.name, String(error));
        if (providerError.kind === 'permanent' || attempt >= this.maxAttempts) throw providerError;
        const baseDelay = Math.min(250 * 2 ** (attempt - 1), 2000);
        const jitteredDelay = Math.floor(Math.random() * baseDelay);
        const retryAfter = Math.min(providerError.retryAfterMs ?? 0, 5000);
        await new Promise((resolve) => setTimeout(resolve, Math.max(retryAfter, baseDelay + jitteredDelay)));
      }
    }
  }

  private trackCost(provider: string, result: AiCompletionResult): void {
    const p = this.pricing[provider] ?? { input: 1, output: 1 };
    const cost = (result.usage.inputTokens / 1_000_000) * p.input + (result.usage.outputTokens / 1_000_000) * p.output;
    this.costTracker.push({
      provider,
      model: result.model,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      estimatedCost: cost,
      latencyMs: result.latencyMs,
      success: true,
    });
    if (this.costTracker.length > 10000) this.costTracker.shift();
  }

  getCostSummary(): { totalRequests: number; totalInputTokens: number; totalOutputTokens: number; totalEstimatedCost: number; byProvider: Record<string, { requests: number; cost: number }> } {
    const summary = { totalRequests: this.costTracker.length, totalInputTokens: 0, totalOutputTokens: 0, totalEstimatedCost: 0, byProvider: {} as Record<string, { requests: number; cost: number }> };
    for (const c of this.costTracker) {
      summary.totalInputTokens += c.inputTokens;
      summary.totalOutputTokens += c.outputTokens;
      summary.totalEstimatedCost += c.estimatedCost;
      const entry = (summary.byProvider[c.provider] ??= { requests: 0, cost: 0 });
      entry.requests++;
      entry.cost += c.estimatedCost;
    }
    return summary;
  }
}
