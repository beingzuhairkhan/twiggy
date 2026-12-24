import { AiProviderFactory } from '../../src/ai/providers/ai-provider.factory';
import { AiProviderError, AiCompletionResult } from '../../src/ai/providers/ai-provider.interface';

const success = (provider: string): AiCompletionResult => ({
  content: 'ok',
  toolCalls: [],
  usage: { inputTokens: 1, outputTokens: 1 },
  provider,
  model: 'test',
  latencyMs: 1,
});

function createFactory(groqComplete: jest.Mock, geminiComplete: jest.Mock) {
  const groq = {
    name: 'groq',
    model: 'groq-test',
    isConfigured: () => true,
    complete: groqComplete,
  };
  const gemini = {
    name: 'gemini',
    model: 'gemini-test',
    isConfigured: () => true,
    complete: geminiComplete,
  };
  const circuit = {
    canAttempt: jest.fn().mockReturnValue(true),
    recordHalfOpenAttempt: jest.fn(),
    recordSuccess: jest.fn(),
    recordFailure: jest.fn(),
  };
  return new AiProviderFactory(groq as never, gemini as never, circuit as never);
}

describe('AI provider fallback', () => {
  it('falls back from Groq 401 to Gemini', async () => {
    const groqComplete = jest.fn().mockRejectedValue(
      new AiProviderError('permanent', 'groq', 'Groq authentication failed', undefined, true),
    );
    const geminiComplete = jest.fn().mockResolvedValue(success('gemini'));
    const factory = createFactory(groqComplete, geminiComplete);
    await expect(factory.complete({ messages: [{ role: 'user', content: 'hello' }] }))
      .resolves.toMatchObject({ provider: 'gemini' });
    expect(groqComplete).toHaveBeenCalledTimes(1);
    expect(geminiComplete).toHaveBeenCalledTimes(1);
  });

  it('does not fall back for a permanent non-auth provider error', async () => {
    const groqComplete = jest.fn().mockRejectedValue(
      new AiProviderError('permanent', 'groq', 'Bad request'),
    );
    const geminiComplete = jest.fn().mockResolvedValue(success('gemini'));
    const factory = createFactory(groqComplete, geminiComplete);
    await expect(factory.complete({ messages: [{ role: 'user', content: 'hello' }] }))
      .rejects.toThrow('Bad request');
    expect(geminiComplete).not.toHaveBeenCalled();
  });

  it('falls back after invalid tool-call JSON', async () => {
    const groqComplete = jest.fn().mockResolvedValue({
      content: '',
      toolCalls: [{ id: '1', name: 'view_cart', arguments: '{bad json' }],
      usage: { inputTokens: 1, outputTokens: 1 },
      provider: 'groq',
      model: 'groq-test',
      latencyMs: 1,
    });
    const geminiComplete = jest.fn().mockResolvedValue(success('gemini'));
    const factory = createFactory(groqComplete, geminiComplete);
    await expect(factory.complete({ messages: [{ role: 'user', content: 'hello' }] }))
      .resolves.toMatchObject({ provider: 'gemini' });
    expect(geminiComplete).toHaveBeenCalledTimes(1);
  });
});
