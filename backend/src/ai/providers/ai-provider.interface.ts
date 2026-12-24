export interface AiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCallId?: string;
  toolName?: string;
  toolCalls?: ToolCallRequest[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>; // JSON Schema
}

export interface AiCompletionRequest {
  messages: AiMessage[];
  tools?: ToolDefinition[];
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  toolChoice?: 'auto' | 'required';
}

export interface ToolCallRequest {
  id: string;
  name: string;
  arguments: string;
}

export interface AiCompletionResult {
  content: string;
  toolCalls: ToolCallRequest[];
  usage: { inputTokens: number; outputTokens: number };
  provider: string;
  model: string;
  latencyMs: number;
}

export interface AiProvider {
  readonly name: string;
  readonly model: string;
  isConfigured(): boolean;
  complete(request: AiCompletionRequest): Promise<AiCompletionResult>;
}

export type ProviderErrorKind =
  | 'transient' // timeout, 5xx, connection issue → fallback allowed
  | 'rate_limited' // respect retry-after → fallback allowed
  | 'permanent'; // auth error, invalid request → do NOT fallback

export class AiProviderError extends Error {
  constructor(
    public readonly kind: ProviderErrorKind,
    public readonly provider: string,
    message: string,
    public readonly retryAfterMs?: number,
    public readonly fallbackAllowed = false,
  ) {
    super(message);
  }
}
