import { Injectable } from '@nestjs/common';
import { UnauthorizedError } from '../../common/exceptions/app-exception';
import { ERROR_CODES } from '../../common/constants/error-codes';

export type ToolName =
  | 'get_usual_order'
  | 'search_restaurants'
  | 'get_menu'
  | 'add_to_cart'
  | 'view_cart'
  | 'preview_order'
  | 'place_order'
  | 'track_order'
  | 'cancel_order';

const AGENT_ALLOWED_TOOLS: ToolName[] = [
  'get_usual_order',
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
];

const MODEL_BLOCKED_TOOLS: ToolName[] = ['cancel_order'];

@Injectable()
export class ToolPolicyService {
  /**
   * Tools the autonomous agent may call on behalf of the model.
   * place_order is only permitted when the conversation carries an explicit
   * user confirmation for the exact current preview.
   */
  assertAgentToolAllowed(
    tool: ToolName,
    opts: { explicitUserConfirmation: boolean; allowCartMutation?: boolean; confirmedCartVersion?: number; currentCartVersion?: number },
  ): void {
    if (!AGENT_ALLOWED_TOOLS.includes(tool)) {
      throw new UnauthorizedError(ERROR_CODES.TOOL_POLICY_VIOLATION, `Tool ${tool} is not available to the agent.`);
    }
    if (MODEL_BLOCKED_TOOLS.includes(tool)) {
      throw new UnauthorizedError(ERROR_CODES.TOOL_POLICY_VIOLATION, 'Cancellation must be performed by the user directly.');
    }
    if ((tool === 'add_to_cart' || tool === 'preview_order') && opts.allowCartMutation === false) {
      throw new UnauthorizedError(ERROR_CODES.TOOL_POLICY_VIOLATION, 'The user asked for recommendations, not a cart change.');
    }
    if (tool === 'place_order') {
      if (!opts.explicitUserConfirmation) {
        throw new UnauthorizedError(ERROR_CODES.TOOL_POLICY_VIOLATION, 'place_order requires explicit user confirmation of the current preview.');
      }
      if (opts.confirmedCartVersion !== undefined && opts.currentCartVersion !== undefined && opts.confirmedCartVersion !== opts.currentCartVersion) {
        throw new UnauthorizedError(ERROR_CODES.TOOL_POLICY_VIOLATION, 'Cart changed after confirmation. A new preview is required.');
      }
    }
  }

  isModelCallable(tool: ToolName): boolean {
    return AGENT_ALLOWED_TOOLS.includes(tool) && !MODEL_BLOCKED_TOOLS.includes(tool);
  }
}
