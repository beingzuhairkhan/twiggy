import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiProvider, AiCompletionRequest, AiCompletionResult, AiProviderError } from './ai-provider.interface';
import { AppConfig } from '../../config/configuration';
import { getEnv, getEnvNumber } from '../../config/env.helper';

interface GroqChatResponse {
  choices: { message: { content: string | null; tool_calls?: { id: string; type: string; function: { name: string; arguments: string } }[] } }[];
  usage?: { prompt_tokens: number; completion_tokens: number };
  error?: { message: string; type: string };
}

@Injectable()
export class GroqProvider implements AiProvider {
  readonly name = 'groq';
  private readonly logger = new Logger(GroqProvider.name);

  constructor(private readonly config: ConfigService<AppConfig, true>) {}

  get model(): string {
    return getEnv(this.config, 'GROQ_MODEL', 'llama-3.3-70b-versatile');
  }

  isConfigured(): boolean {
    return Boolean(getEnv(this.config, 'GROQ_API_KEY'));
  }

  async complete(request: AiCompletionRequest): Promise<AiCompletionResult> {
    const apiKey = getEnv(this.config, 'GROQ_API_KEY');
    const timeoutMs = request.timeoutMs ?? getEnvNumber(this.config, 'GROQ_TIMEOUT_MS', 30000);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    if (request.signal) {
      request.signal.addEventListener('abort', () => controller.abort(), { once: true });
    }
    const started = Date.now();
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages: request.messages.map((m) => {
            if (m.role === 'assistant' && m.toolCalls?.length) {
              return {
                role: 'assistant',
                content: m.content || null,
                tool_calls: m.toolCalls.map(tool => ({
                  id: tool.id,
                  type: 'function',
                  function: { name: tool.name, arguments: tool.arguments },
                })),
              };
            }
            if (m.role === 'tool') {
              return {
                role: 'tool',
                content: m.content,
                tool_call_id: m.toolCallId,
                name: m.toolName,
              };
            }
            return { role: m.role, content: m.content };
          }),
          tools: request.tools?.map((t) => ({
            type: 'function',
            function: { name: t.name, description: t.description, parameters: t.parameters },
          })),
          tool_choice: request.toolChoice,
          max_tokens: request.maxTokens ?? 2048,
          temperature: request.temperature ?? 0.3,
        }),
        signal: controller.signal,
      });

      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('retry-after') ?? 0) * 1000;
        throw new AiProviderError('rate_limited', this.name, 'Groq rate limited', retryAfterMsOr(retryAfter));
      }
      if (res.status >= 500) {
        throw new AiProviderError('transient', this.name, `Groq server error ${res.status}`);
      }
      if (res.status === 401 || res.status === 403) {
        throw new AiProviderError(
          'permanent',
          this.name,
          'Groq authentication failed',
          undefined,
          res.status === 401,
        );
      }
      if (!res.ok) {
        throw new AiProviderError('permanent', this.name, `Groq request failed: ${res.status}`);
      }

      const data = (await res.json()) as GroqChatResponse;
      if (data.error) {
        throw new AiProviderError('permanent', this.name, data.error.message);
      }
      const choice = data.choices[0];
      return {
        content: choice?.message?.content ?? '',
        toolCalls: (choice?.message?.tool_calls ?? []).map((tc) => ({
          id: tc.id,
          name: tc.function.name,
          arguments: tc.function.arguments,
        })),
        usage: {
          inputTokens: data.usage?.prompt_tokens ?? 0,
          outputTokens: data.usage?.completion_tokens ?? 0,
        },
        provider: this.name,
        model: this.model,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      if (err instanceof AiProviderError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new AiProviderError('transient', this.name, 'Groq request timed out');
      }
      throw new AiProviderError('transient', this.name, `Groq connection error: ${err instanceof Error ? err.message : 'unknown'}`);
    } finally {
      clearTimeout(timeout);
    }
  }
}

function retryAfterMsOr(ms: number): number | undefined {
  return ms > 0 ? ms : undefined;
}
