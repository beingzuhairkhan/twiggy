import { GenieAgentService } from '../../src/ai/agent/genie-agent.service';
import { AgentStateService } from '../../src/ai/agent/agent-state.service';
import { IntentParserService } from '../../src/ai/agent/intent-parser.service';
import { ToolPolicyService } from '../../src/ai/guardrails/tool-policy.service';

function createAgent(
  dishes: Record<string, unknown>[],
  options: {
    toolCalls?: { id: string; name: string; arguments: string }[];
    history?: { role: string; content: string }[];
    executionResponses?: unknown[];
  } = {},
) {
  const defaultResponses = [
    {
      results: [{
        ok: true,
        result: {
          restaurant: { id: 'restaurant-1', name: 'Tadka Cafe 56' },
          dishes,
        },
      }],
      traces: [],
    },
    {
      results: [{
        ok: true,
        result: {
          items: [{ dishId: 'dish-1', name: 'Prawn Curry', quantity: 1, itemTotal: 706 }],
          total: 706,
        },
      }],
      traces: [],
    },
  ];
  const executeForTurn = jest.fn();
  for (const response of options.executionResponses ?? defaultResponses) {
    executeForTurn.mockResolvedValueOnce(response);
  }
  const toolExecutor = { executeForTurn };
  const conversationService = {
    getOrCreate: jest.fn().mockResolvedValue({ conversationId: 'conversation-1' }),
    appendMessage: jest.fn(),
    setState: jest.fn(),
    getContext: jest.fn().mockResolvedValue([
      ...(options.history ?? []),
      { role: 'user', content: 'Add one Prawn Curry to my cart' },
    ]),
    summarize: jest.fn().mockReturnValue(''),
  };
  const providerFactory = {
    complete: jest.fn().mockResolvedValue({
      content: 'I found 7 dishes at Tadka Cafe 56.',
      toolCalls: options.toolCalls ?? [{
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
  it('uses the MCP tool chain for a constrained general request', async () => {
    const restaurant = { id: '6b2b9556c3ca36acd2e10f53', name: 'Tadka Cafe 56' };
    const { agent, toolExecutor } = createAgent([], {
      executionResponses: [
        { results: [{ ok: true, result: { total: 1, restaurants: [restaurant] } }], traces: [{ tool: 'search_restaurants', args: {}, startedAt: 1, success: true }] },
        { results: [{ ok: true, result: { restaurant, dishes: [{ id: 'dish-1', name: 'Paneer Biryani', price: 250, isAvailable: true }] } }], traces: [{ tool: 'get_menu', args: {}, startedAt: 1, success: true }] },
        { results: [{ ok: true, result: { items: [{ dishId: 'dish-1', name: 'Paneer Biryani', quantity: 1 }], total: 250 } }], traces: [{ tool: 'add_to_cart', args: {}, startedAt: 1, success: true }] },
        { results: [{ ok: true, result: { items: [{ dishId: 'dish-1', name: 'Paneer Biryani', quantity: 1 }], total: 250 } }], traces: [{ tool: 'view_cart', args: {}, startedAt: 1, success: true }] },
        { results: [{ ok: true, result: { confirmationId: 'confirmation-1', cartSummary: { cartVersion: 1 }, pricing: { total: 250 } } }], traces: [{ tool: 'preview_order', args: {}, startedAt: 1, success: true }] },
      ],
    });

    const result = await agent.handleMessage({
      userId: 'user-1',
      message: 'order something spicy under 300, I am vegetarian',
    });

    expect(toolExecutor.executeForTurn).toHaveBeenCalledTimes(5);
    expect(result.reply).toContain('reply "yes"');
    expect(result.toolTraces).toHaveLength(5);
  });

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

  it('looks up the dish when the model omits tools but chat history identifies one restaurant', async () => {
    const restaurantId = '6b2b9556c3ca36acd2e10f53';
    const { agent, toolExecutor } = createAgent([
      { id: 'dish-1', name: 'Prawn Curry', price: 706, isAvailable: true },
    ], {
      toolCalls: [],
      history: [{
        role: 'assistant',
        content: `I found one restaurant: [Tadka Cafe 56](/restaurants/${restaurantId})`,
      }],
    });

    const result = await agent.handleMessage({
      userId: 'user-1',
      message: 'Add one Prawn Curry to my cart',
    });

    expect(toolExecutor.executeForTurn).toHaveBeenCalledTimes(2);
    expect(toolExecutor.executeForTurn.mock.calls[0][1]).toEqual([{
      name: 'get_menu',
      args: { restaurantId, q: 'Prawn Curry' },
    }]);
    expect(result.reply).toContain('Added 1 × Prawn Curry to your cart.');
  });

  it('asks only for the restaurant when the model omits tools and history has no restaurant', async () => {
    const { agent, toolExecutor } = createAgent([], { toolCalls: [] });

    const result = await agent.handleMessage({
      userId: 'user-1',
      message: 'Add one Prawn Curry to my cart',
    });

    expect(toolExecutor.executeForTurn).not.toHaveBeenCalled();
    expect(result.reply).toContain('Which restaurant should I use?');
    expect(result.reply).toContain('Prawn Curry');
    expect(result.reply).not.toContain('which dish');
  });

  it('searches returned restaurant menus when the model mistakenly searches restaurants for a dish add', async () => {
    const restaurants = [
      { id: '6b2b9556c3ca36acd2e10f65', name: 'Desi Kitchen 74' },
      { id: '6b2b9556c3ca36acd2e10f1d', name: 'Dosa Express 2' },
      { id: '6b2b9556c3ca36acd2e10f7d', name: 'Dosa Junction 98' },
    ];
    const { agent, toolExecutor } = createAgent([], {
      toolCalls: [{
        id: 'restaurant-search',
        name: 'search_restaurants',
        arguments: JSON.stringify({ cuisine: 'south indian', limit: 3 }),
      }],
      executionResponses: [
        { results: [{ ok: true, result: { total: 3, restaurants } }], traces: [] },
        { results: [{ ok: true, result: { restaurant: restaurants[0], dishes: [] } }], traces: [] },
        { results: [{ ok: true, result: { restaurant: restaurants[1], dishes: [{ id: 'mutton-dish', name: 'Mutton Biryani', price: 520, isAvailable: true }] } }], traces: [] },
        { results: [{ ok: true, result: { restaurant: restaurants[2], dishes: [] } }], traces: [] },
        { results: [{ ok: true, result: { items: [{ dishId: 'mutton-dish', name: 'Mutton Biryani', quantity: 1 }], total: 546 } }], traces: [] },
      ],
    });

    const result = await agent.handleMessage({
      userId: 'user-1',
      message: 'add this Mutton Biryani',
    });

    expect(toolExecutor.executeForTurn).toHaveBeenCalledTimes(5);
    expect(toolExecutor.executeForTurn.mock.calls[1][1]).toEqual([{
      name: 'get_menu',
      args: { restaurantId: restaurants[0].id, q: 'Mutton Biryani' },
    }]);
    expect(toolExecutor.executeForTurn.mock.calls[4][1]).toEqual([{
      name: 'add_to_cart',
      args: { dishId: 'mutton-dish', quantity: 1 },
    }]);
    expect(result.reply).toContain('Added 1 × Mutton Biryani to your cart.');
    expect(result.toolResults?.map((tool) => tool.tool)).toEqual(['add_to_cart']);
  });

  it('asks which restaurant when an exact dish exists in more than one searched menu', async () => {
    const restaurants = [
      { id: '6b2b9556c3ca36acd2e10f65', name: 'Desi Kitchen 74' },
      { id: '6b2b9556c3ca36acd2e10f1d', name: 'Dosa Express 2' },
    ];
    const { agent, toolExecutor } = createAgent([], {
      toolCalls: [{
        id: 'restaurant-search',
        name: 'search_restaurants',
        arguments: JSON.stringify({ limit: 2 }),
      }],
      executionResponses: [
        { results: [{ ok: true, result: { total: 2, restaurants } }], traces: [] },
        { results: [{ ok: true, result: { restaurant: restaurants[0], dishes: [{ id: 'dish-1', name: 'Mutton Biryani', price: 520, isAvailable: true }] } }], traces: [] },
        { results: [{ ok: true, result: { restaurant: restaurants[1], dishes: [{ id: 'dish-2', name: 'Mutton Biryani', price: 610, isAvailable: true }] } }], traces: [] },
      ],
    });

    const result = await agent.handleMessage({
      userId: 'user-1',
      message: 'add this Mutton Biryani',
    });

    expect(toolExecutor.executeForTurn).toHaveBeenCalledTimes(3);
    expect(result.reply).toContain('multiple exact matches');
    expect(result.reply).toContain('Desi Kitchen 74');
    expect(result.reply).toContain('Dosa Express 2');
    expect(result.reply).toContain('Your cart has not been changed.');
  });

  it('does not show unrelated restaurant recommendations when the requested dish is unavailable', async () => {
    const restaurants = [
      { id: '6b2b9556c3ca36acd2e10f65', name: 'Desi Kitchen 74' },
      { id: '6b2b9556c3ca36acd2e10f1d', name: 'Dosa Express 2' },
      { id: '6b2b9556c3ca36acd2e10f7d', name: 'Dosa Junction 98' },
    ];
    const { agent, toolExecutor } = createAgent([], {
      toolCalls: [{
        id: 'restaurant-search',
        name: 'search_restaurants',
        arguments: JSON.stringify({ cuisine: 'south indian', limit: 3 }),
      }],
      executionResponses: [
        { results: [{ ok: true, result: { total: 3, restaurants } }], traces: [] },
        ...restaurants.map((restaurant) => ({
          results: [{ ok: true, result: { restaurant, dishes: [] } }],
          traces: [],
        })),
      ],
    });

    const result = await agent.handleMessage({
      userId: 'user-1',
      message: 'add this Mutton Biryani',
    });

    expect(toolExecutor.executeForTurn).toHaveBeenCalledTimes(4);
    expect(result.reply).toContain('couldn\'t find an available exact match');
    expect(result.reply).toContain('Which restaurant should I check?');
    expect(result.reply).not.toContain('Desi Kitchen 74');
    expect(result.toolResults).toEqual([]);
  });
});
