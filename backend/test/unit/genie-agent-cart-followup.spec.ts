import { GenieAgentService } from '../../src/ai/agent/genie-agent.service';
import { AgentStateService } from '../../src/ai/agent/agent-state.service';
import { IntentParserService } from '../../src/ai/agent/intent-parser.service';
import { ToolPolicyService } from '../../src/ai/guardrails/tool-policy.service';
import { AiProviderError } from '../../src/ai/providers/ai-provider.interface';

const restaurantId = '6b2b9556c3ca36acd2e10f53';
const dishId = '6b2b9558c3ca36acd2e114f3';

function createAgent(
  executionResponses: unknown[],
  session: Record<string, unknown> = {},
  profile: Record<string, unknown> = {},
  providerError?: Error,
) {
  const executeForTurn = jest.fn();
  for (const response of executionResponses) executeForTurn.mockResolvedValueOnce(response);
  const state = { ...session };
  const conversationService = {
    getOrCreate: jest.fn().mockResolvedValue({ conversationId: 'conversation-1' }),
    appendMessage: jest.fn(),
    setState: jest.fn(),
    getContext: jest.fn().mockResolvedValue([
      { role: 'assistant', content: 'Previous recommendation' },
      { role: 'user', content: 'Add one Prawn Curry' },
    ]),
    summarize: jest.fn().mockReturnValue(''),
    getAgentContext: jest.fn().mockImplementation(async () => state),
    mergeAgentContext: jest.fn().mockImplementation(async (_id, _uid, patch) => Object.assign(state, patch)),
    clearAgentContextKeys: jest.fn().mockImplementation(async (_id, _uid, keys) => {
      for (const key of keys) delete state[key];
    }),
  };
  const complete = providerError ? jest.fn().mockRejectedValue(providerError) : jest.fn();
  const agent = new GenieAgentService(
    { complete } as never,
    conversationService as never,
    new AgentStateService(),
    { executeForTurn } as never,
    { buildSystemPrompt: jest.fn().mockReturnValue('system') } as never,
    new IntentParserService(),
    { getProfile: jest.fn().mockResolvedValue({ name: 'Test', allergens: [], ...profile }) } as never,
    new ToolPolicyService(),
    { emitToUser: jest.fn() } as never,
  );
  return { agent, executeForTurn, state };
}

function searchResponse() {
  return {
    results: [{ ok: true, result: {
      total: 1,
      restaurants: [{ id: restaurantId, name: 'Tadka Cafe 56', rating: 4.8, etaMinutes: 30 }],
    } }],
    traces: [],
  };
}

function menuResponse(name = 'Prawn Curry', price = 706, isOpen = true) {
  return {
    results: [{ ok: true, result: {
      restaurant: { id: restaurantId, name: 'Tadka Cafe 56', isOpen, etaMinutes: 30 },
      dishes: [{ id: dishId, name, price, isAvailable: true, rating: 4.8, isVeg: false }],
    } }],
    traces: [],
  };
}

function viewResponse(total = 0) {
  return {
    results: [{ ok: true, result: { cartId: 'cart-1', empty: total === 0, items: [], total } }],
    traces: [],
  };
}

function addResponse(total = 706) {
  return {
    results: [{ ok: true, result: { cartId: 'cart-1', items: [{ dishId, name: 'Prawn Curry', quantity: 1 }], total } }],
    traces: [],
  };
}

function previewResponse() {
  return {
    results: [{ ok: true, result: {
      confirmationId: 'confirmation-1',
      cartSummary: { cartVersion: 1 },
      pricing: { total: 706 },
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    } }],
    traces: [],
  };
}

describe('Genie multi-turn server state', () => {
  it('adds a fresh Prawn Curry directly without get_menu after confirmation', async () => {
    const { agent, executeForTurn, state } = createAgent([
      searchResponse(), menuResponse(), viewResponse(), addResponse(), viewResponse(706), previewResponse(),
    ]);
    const result = await agent.handleMessage({ userId: 'user-1', message: 'Add one Prawn Curry' });
    expect(executeForTurn).toHaveBeenCalledTimes(6);
    expect(result.reply).toContain('Added 1 × Prawn Curry');
    expect(state.pendingConfirmation).toBeDefined();
  });

  it('saves a high-value pending action and resumes it without get_menu', async () => {
    const pendingAction = {
      type: 'add_to_cart',
      restaurantId,
      restaurantName: 'Tadka Cafe 56',
      dishId,
      dishName: 'Prawn Curry',
      quantity: 1,
      pricePaise: 70600,
      totalPaise: 220600,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    };
    const { agent, executeForTurn } = createAgent(
      [viewResponse(), addResponse(2206), viewResponse(2206), previewResponse()],
      { pendingAction },
    );
    const result = await agent.handleMessage({ userId: 'user-1', message: 'yes confirm' });
    expect(executeForTurn).toHaveBeenCalledTimes(4);
    expect(executeForTurn.mock.calls[0][1][0].name).toBe('view_cart');
    expect(executeForTurn.mock.calls[1][1][0].name).toBe('add_to_cart');
    expect(result.reply).toContain('Added 1 × Prawn Curry');
  });

  it('asks for confirmation before adding when current cart plus item exceeds ₹2,000', async () => {
    const { agent, executeForTurn, state } = createAgent([
      searchResponse(), menuResponse(), viewResponse(1500),
    ]);
    const result = await agent.handleMessage({ userId: 'user-1', message: 'Add one Prawn Curry' });
    expect(executeForTurn).toHaveBeenCalledTimes(3);
    expect(result.reply).toContain('exceeds ₹2,000');
    expect((state.pendingAction as { dishId: string }).dishId).toBe(dishId);
  });

  it('resolves highest rated, cheapest, and second option from server state', async () => {
    const options = [
      { index: 1, restaurantId, restaurantName: 'Masala Cafe 68', dishId, dishName: 'Mutton Biryani', pricePaise: 18400, rating: 4.2, etaMinutes: 35 },
      { index: 2, restaurantId: '6b2b9556c3ca36acd2e10f65', restaurantName: 'Tiffin Co 116', dishId: '6b2b9558c3ca36acd2e114f4', dishName: 'Mutton Biryani', pricePaise: 34300, rating: 4.8, etaMinutes: 25 },
    ];
    const responses = [viewResponse(), addResponse(184), viewResponse(184), previewResponse()];
    const { agent, executeForTurn } = createAgent(responses, { lastOptions: options });
    const result = await agent.handleMessage({ userId: 'user-1', message: 'Add which is good rating to my cart' });
    expect(executeForTurn).toHaveBeenCalledTimes(4);
    expect(executeForTurn.mock.calls[1][1][0].args.dishId).toBe(options[1].dishId);
    expect(result.reply).toContain('Added');
  });

  it('resolves cheapest and second option from the same saved options', async () => {
    const options = [
      { index: 1, restaurantId, restaurantName: 'Masala Cafe 68', dishId, dishName: 'Mutton Biryani', pricePaise: 18400, rating: 4.2, etaMinutes: 35 },
      { index: 2, restaurantId: '6b2b9556c3ca36acd2e10f65', restaurantName: 'Tiffin Co 116', dishId: '6b2b9558c3ca36acd2e114f4', dishName: 'Mutton Biryani', pricePaise: 34300, rating: 4.8, etaMinutes: 25 },
    ];
    const cheapest = createAgent(
      [viewResponse(), addResponse(184), viewResponse(184), previewResponse()],
      { lastOptions: options },
    );
    await cheapest.agent.handleMessage({ userId: 'user-1', message: 'Add cheapest wala to my cart' });
    expect(cheapest.executeForTurn.mock.calls[1][1][0].args.dishId).toBe(dishId);

    const second = createAgent(
      [viewResponse(), addResponse(343), viewResponse(343), previewResponse()],
      { lastOptions: options },
    );
    await second.agent.handleMessage({ userId: 'user-1', message: 'Add second one to my cart' });
    expect(second.executeForTurn.mock.calls[1][1][0].args.dishId).toBe(options[1].dishId);
  });

  it('matches copy-pasted restaurant, dish and price to saved option', async () => {
    const options = [
      { index: 1, restaurantId, restaurantName: 'Tiffin Co 116', dishId, dishName: 'Mutton Biryani', pricePaise: 34300, rating: 4.8, etaMinutes: 25 },
    ];
    const { agent, executeForTurn } = createAgent(
      [viewResponse(), addResponse(343), viewResponse(343), previewResponse()],
      { lastOptions: options },
    );
    const result = await agent.handleMessage({
      userId: 'user-1',
      message: 'Add Tiffin Co 116: Mutton Biryani — ₹343.00 to my cart',
    });
    expect(executeForTurn.mock.calls[1][1][0].args.dishId).toBe(dishId);
    expect(result.reply).toContain('Added');
  });

  it('deduplicates same-restaurant fuzzy variants and adds the best match', async () => {
    const { agent, executeForTurn, state } = createAgent([
      searchResponse(),
      {
        results: [{ ok: true, result: {
          restaurant: { id: restaurantId, name: 'Masala Cafe 68', isOpen: true, etaMinutes: 30 },
          dishes: [
            { id: dishId, name: 'Butter Chicken (Special)', price: 184, isAvailable: true, rating: 4.8 },
            { id: '6b2b9558c3ca36acd2e114f4', name: 'Butter Chicken (Regular)', price: 150, isAvailable: true, rating: 4.5 },
          ],
        } }],
        traces: [],
      },
      viewResponse(),
      addResponse(184),
      viewResponse(184),
      previewResponse(),
    ]);
    const result = await agent.handleMessage({ userId: 'user-1', message: 'Add Butter Chicken (Special)' });
    expect(executeForTurn).toHaveBeenCalledTimes(6);
    expect(result.reply).toContain('Added');
    expect(state.lastOptions).toBeUndefined();
  });

  it('does not place or add when confirmation has no pending state', async () => {
    const { agent, executeForTurn } = createAgent([]);
    const result = await agent.handleMessage({ userId: 'user-1', message: 'yes confirm' });
    expect(executeForTurn).not.toHaveBeenCalled();
    expect(result.reply).toContain('no pending');
  });

  it('returns a useful fallback when both providers fail', async () => {
    const { agent } = createAgent([], {}, {}, new AiProviderError('permanent', 'none', 'Both providers failed'));
    const result = await agent.handleMessage({ userId: 'user-1', message: 'hello' });
    expect(result.reply).toContain('could not reach its AI service');
  });

  it('make it two updates the same saved cart dish', async () => {
    const { agent, executeForTurn } = createAgent([
      {
        results: [{ ok: true, result: { items: [{ dishId, name: 'Prawn Curry', quantity: 1 }], total: 706 } }],
        traces: [],
      },
      {
        results: [{ ok: true, result: { items: [{ dishId, name: 'Prawn Curry', quantity: 2 }], total: 1412 } }],
        traces: [],
      },
    ]);
    const result = await agent.handleMessage({ userId: 'user-1', message: 'make it two' });
    expect(executeForTurn).toHaveBeenCalledTimes(2);
    expect(executeForTurn.mock.calls[1][1][0].args).toEqual({ dishId, quantity: 1 });
    expect(result.reply).toContain('Updated');
  });

  it('blocks a veg user from a prawn dish before confirmation', async () => {
    const { agent, executeForTurn } = createAgent([
      { results: [{ ok: true, result: { total: 0, restaurants: [] } }], traces: [] },
    ], {}, { dietaryPreference: 'veg' });
    const result = await agent.handleMessage({ userId: 'user-1', message: 'Add Prawn Curry' });
    expect(executeForTurn).toHaveBeenCalledTimes(1);
    expect(result.reply).toContain("couldn't find");
  });

  it('retries a failed get_menu once and does not expose raw tool errors', async () => {
    const { agent, executeForTurn } = createAgent([
      searchResponse(),
      { results: [{ ok: false, errorMessage: 'Restaurant not found' }], traces: [] },
      menuResponse(),
      viewResponse(),
      addResponse(),
      viewResponse(706),
      previewResponse(),
    ]);
    const result = await agent.handleMessage({ userId: 'user-1', message: 'Add one Prawn Curry' });
    expect(executeForTurn).toHaveBeenCalledTimes(7);
    expect(result.reply).not.toContain('Restaurant not found');
    expect(result.reply).toContain('Added');
  });
});
