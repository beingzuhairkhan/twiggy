import { ToolExecutorService } from '../../src/ai/agent/tool-executor.service';
import { ToolPolicyService } from '../../src/ai/guardrails/tool-policy.service';

const userId = '6b2b9556c3ca36acd2e10f01';
const restaurantId = '6b2b9556c3ca36acd2e10f02';
const dishId = '6b2b9558c3ca36acd2e114f3';
const orderId = '6b2b9556c3ca36acd2e10f03';

function createExecutor(policy = new ToolPolicyService()) {
  const registry = {
    searchRestaurants: jest.fn().mockResolvedValue({}),
    getMenu: jest.fn().mockResolvedValue({}),
    addToCart: jest.fn().mockResolvedValue({}),
    viewCart: jest.fn().mockResolvedValue({}),
    previewOrder: jest.fn().mockResolvedValue({}),
    placeOrder: jest.fn().mockResolvedValue({}),
    trackOrder: jest.fn().mockResolvedValue({}),
    cancelOrder: jest.fn().mockResolvedValue({}),
  };
  const executor = new ToolExecutorService(registry as never, policy);
  return { executor, registry };
}

describe('ToolExecutor schema and view_cart routing', () => {
  it('routes view_cart to the userId-only registry method', async () => {
    const { executor, registry } = createExecutor();
    const result = await executor.executeForTurn(
      userId,
      [{ name: 'view_cart', args: {} }],
      { explicitUserConfirmation: false },
    );
    expect(result.results[0].ok).toBe(true);
    expect(registry.viewCart).toHaveBeenCalledWith(userId);
  });

  it('normalizes null view_cart args to an empty object', async () => {
    const { executor, registry } = createExecutor();
    const result = await executor.executeForTurn(
      userId,
      [{ name: 'view_cart', args: null as never }],
      { explicitUserConfirmation: false },
    );
    expect(result.results[0].ok).toBe(true);
    expect(registry.viewCart).toHaveBeenCalledWith(userId);
  });

  it('accepts valid args for all eight tools', async () => {
    const { executor, registry } = createExecutor({ assertAgentToolAllowed: jest.fn() } as never);
    const calls = [
      { name: 'search_restaurants', args: { city: 'Bengaluru', q: 'Prawn Curry', limit: 10 } },
      { name: 'get_menu', args: { restaurantId, q: 'Prawn Curry', limit: 10 } },
      { name: 'add_to_cart', args: { dishId, quantity: 1 } },
      { name: 'view_cart', args: {} },
      { name: 'preview_order', args: { deliveryAddress: { address: 'Test' } } },
      { name: 'place_order', args: { confirmationId: 'confirmation', idempotencyKey: 'idempotency-key' } },
      { name: 'track_order', args: { orderId, latest: true } },
      { name: 'cancel_order', args: { orderId, reason: 'Changed my mind' } },
    ];
    const result = await executor.executeForTurn(
      userId,
      calls,
      { explicitUserConfirmation: true, confirmedCartVersion: 1, currentCartVersion: 1 },
    );
    expect(result.results.every(item => item.ok)).toBe(true);
    expect(registry.searchRestaurants).toHaveBeenCalledTimes(1);
    expect(registry.getMenu).toHaveBeenCalledTimes(1);
    expect(registry.addToCart).toHaveBeenCalledTimes(1);
    expect(registry.viewCart).toHaveBeenCalledTimes(1);
    expect(registry.previewOrder).toHaveBeenCalledTimes(1);
    expect(registry.placeOrder).toHaveBeenCalledTimes(1);
    expect(registry.trackOrder).toHaveBeenCalledTimes(1);
    expect(registry.cancelOrder).toHaveBeenCalledTimes(1);
  });
});
