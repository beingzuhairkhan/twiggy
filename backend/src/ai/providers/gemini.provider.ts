import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiProvider, AiCompletionRequest, AiCompletionResult, AiProviderError } from './ai-provider.interface';
import { AppConfig } from '../../config/configuration';
import { getEnv, getEnvNumber } from '../../config/env.helper';

interface GeminiResponse {
  candidates: { content: { parts: { text?: string; functionCall?: { name: string; args?: Record<string, unknown> } }[] } }[];
  usageMetadata?: { promptTokenCount: number; candidatesTokenCount: number };
  error?: { message: string; code: number };
}

@Injectable()
export class GeminiProvider implements AiProvider {
  readonly name = 'gemini';
  private readonly logger = new Logger(GeminiProvider.name);

  constructor(private readonly config: ConfigService<AppConfig, true>) {}

  get model(): string {
    return getEnv(this.config, 'GEMINI_MODEL', 'gemini-3.5-flash-lite');
  }

  isConfigured(): boolean {
    return Boolean(getEnv(this.config, 'GEMINI_API_KEY'));
  }

  async complete(request: AiCompletionRequest): Promise<AiCompletionResult> {
    const apiKey = getEnv(this.config, 'GEMINI_API_KEY');
    const timeoutMs = request.timeoutMs ?? getEnvNumber(this.config, 'GEMINI_TIMEOUT_MS', 30000);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    if (request.signal) {
      request.signal.addEventListener('abort', () => controller.abort(), { once: true });
    }
    const started = Date.now();
    try {
      const system = request.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
      const contents = request.messages
        .filter((m) => m.role !== 'system')
        .map((m) => {
          if (m.role === 'assistant' && m.toolCalls?.length) {
            return {
              role: 'model',
              parts: m.toolCalls.map(tool => ({
                functionCall: { name: tool.name, args: JSON.parse(tool.arguments) as Record<string, unknown> },
              })),
            };
          }
          if (m.role === 'tool') {
            let response: Record<string, unknown>;
            try { response = JSON.parse(m.content) as Record<string, unknown>; }
            catch { response = { result: m.content }; }
            return {
              role: 'user',
              parts: [{
                functionResponse: {
                  name: m.toolName ?? 'tool',
                  response,
                },
              }],
            };
          }
          return {
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          };
        });

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey ?? '' },
          body: JSON.stringify({
            contents,
            systemInstruction: system ? { parts: [{ text: system }] } : undefined,
            tools: request.tools?.length
              ? [
                  {
                    functionDeclarations: request.tools.map((t) => ({
                      name: t.name,
                      description: t.description,
                      parameters: t.parameters,
                    })),
                  },
                ]
              : undefined,
            generationConfig: {
              maxOutputTokens: request.maxTokens ?? 2048,
              temperature: request.temperature ?? 0.3,
            },
            toolConfig: request.toolChoice
              ? {
                  functionCallingConfig: {
                    mode: request.toolChoice === 'required' ? 'ANY' : 'AUTO',
                  },
                }
              : undefined,
          }),
          signal: controller.signal,
        },
      );

      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('retry-after') ?? 0) * 1000;
        throw new AiProviderError('rate_limited', this.name, 'Gemini rate limited', retryAfter > 0 ? retryAfter : undefined);
      }
      if (res.status >= 500) {
        throw new AiProviderError('transient', this.name, `Gemini server error ${res.status}`);
      }
      if (res.status === 401 || res.status === 403) {
        throw new AiProviderError('permanent', this.name, 'Gemini authentication failed');
      }
      if (!res.ok) {
        throw new AiProviderError('permanent', this.name, `Gemini request failed: ${res.status}`);
      }

      const data = (await res.json()) as GeminiResponse;
      if (data.error) {
        throw new AiProviderError('permanent', this.name, data.error.message);
      }
      const parts = data.candidates?.[0]?.content?.parts ?? [];
      const content = parts.filter((p) => p.text).map((p) => p.text).join('');
      const toolCalls = parts
        .filter((p) => p.functionCall)
        .map((p, i) => ({
          id: `gemini_call_${i}`,
          name: p.functionCall!.name,
          arguments: JSON.stringify(p.functionCall!.args ?? {}),
        }));
      return {
        content,
        toolCalls,
        usage: {
          inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
          outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
        },
        provider: this.name,
        model: this.model,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      if (err instanceof AiProviderError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new AiProviderError('transient', this.name, 'Gemini request timed out');
      }
      throw new AiProviderError('transient', this.name, `Gemini connection error: ${err instanceof Error ? err.message : 'unknown'}`);
    } finally {
      clearTimeout(timeout);
    }
  }
}
