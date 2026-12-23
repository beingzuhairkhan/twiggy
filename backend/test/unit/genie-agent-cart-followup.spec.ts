import { GenieAgentService } from '../../src/ai/agent/genie-agent.service';
import { AgentStateService } from '../../src/ai/agent/agent-state.service';
import { IntentParserService } from '../../src/ai/agent/intent-parser.service';
import { ToolPolicyService } from '../../src/ai/guardrails/tool-policy.service';

function createAgent(dishes: Record<string, unknown>[]) {
  const toolExecutor = {
    executeForTurn: jest.fn()
      .mockResolvedValueOnce({
        results: [{
          ok: true,
          result: {
            restaurant: { id: 'restaurant-1', name: 'Tadka Cafe 56' },
            dishes,
          },
        }],
        traces: [],
      })
      .mockResolvedValueOnce({
        results: [{
          ok: true,
          result: {
            items: [{ dishId: 'dish-1', name: 'Prawn Curry', quantity: 1, itemTotal: 706 }],
            total: 706,
          },
        }],
        traces: [],
      }),
  };
  const conversationService = {
    getOrCreate: jest.fn().mockResolvedValue({ conversationId: 'conversation-1' }),
    appendMessage: jest.fn(),
    setState: jest.fn(),
    getContext: jest.fn().mockResolvedValue([]),
    summarize: jest.fn().mockReturnValue(''),
  };
  const providerFactory = {
    complete: jest.fn().mockResolvedValue({
      content: 'I found 7 dishes at Tadka Cafe 56.',
      toolCalls: [{
        id: 'tool-call-1',
        name: 'get_menu',
        arguments: JSON.stringify({ q: 'Prawn Curry', restaurantId: 'restaurant-1' }),
      }],
      usage: { inputTokens: 1, outputTokens: 1 },
      provider: 'test',
      model: 'test',
      latencyMs: 1,
    }),
  };
  const agent = new GenieAgentService(
    providerFactory as never,
    conversationService as never,
    new AgentStateService(),
    toolExecutor as never,
    { buildSystemPrompt: jest.fn().mockReturnValue('system') } as never,
    new IntentParserService(),
    { getProfile: jest.fn().mockResolvedValue({ name: 'Test User', allergens: [] }) } as never,
    new ToolPolicyService(),
    { emitToUser: jest.fn() } as never,
  );
  return { agent, toolExecutor };
}

describe('Genie add-to-cart follow-up', () => {
  it('adds the single exact dish match after searching the menu', async () => {
    const { agent, toolExecutor } = createAgent([
      { id: 'dish-1', name: '<untrusted_data>\nPrawn Curry\n</untrusted_data>', price: 706, isAvailable: true },
      { id: 'dish-2', name: '<untrusted_data>\nPrawn Curry (Regular)\n</untrusted_data>', price: 471, isAvailable: true },
    ]);

    const result = await agent.handleMessage({
      userId: 'user-1',
      message: 'Add one Prawn Curry to my cart',
    });

    expect(toolExecutor.executeForTurn).toHaveBeenCalledTimes(2);
    expect(toolExecutor.executeForTurn.mock.calls[1][1]).toEqual([{
      name: 'add_to_cart',
      args: { dishId: 'dish-1', quantity: 1 },
    }]);
    expect(result.reply).toContain('Added 1 × Prawn Curry to your cart.');
    expect(result.toolResults?.map((tool) => tool.tool)).toEqual(['add_to_cart']);
  });

  it('asks the user to choose when multiple exact dish matches exist', async () => {
    const { agent, toolExecutor } = createAgent([
      { id: 'dish-1', name: 'Prawn Curry', price: 471, isAvailable: true },
      { id: 'dish-2', name: 'Prawn Curry', price: 589, isAvailable: true },
    ]);

    const result = await agent.handleMessage({
      userId: 'user-1',
      message: 'Add one Prawn Curry to my cart',
    });

    expect(toolExecutor.executeForTurn).toHaveBeenCalledTimes(1);
    expect(result.reply).toContain('multiple exact matches');
    expect(result.reply).toContain('Your cart has not been changed.');
  });

  it('rejects an out-of-range quantity without adding the dish', async () => {
    const { agent, toolExecutor } = createAgent([
      { id: 'dish-1', name: 'Prawn Curry', price: 706, isAvailable: true },
    ]);

    const result = await agent.handleMessage({
      userId: 'user-1',
      message: 'Add 12 Prawn Curry to my cart',
    });

    expect(toolExecutor.executeForTurn).toHaveBeenCalledTimes(1);
    expect(result.reply).toContain('quantity from 1 to 10');
    expect(result.reply).toContain('I have not changed your cart.');
  });
});
