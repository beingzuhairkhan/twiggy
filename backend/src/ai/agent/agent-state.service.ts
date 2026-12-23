import { Injectable } from '@nestjs/common';

export const AGENT_STATES = [
  'IDLE',
  'UNDERSTANDING_REQUEST',
  'NEEDS_CLARIFICATION',
  'SEARCHING',
  'RECOMMENDING',
  'CART_MODIFICATION',
  'PREVIEW_READY',
  'AWAITING_CONFIRMATION',
  'PLACING_ORDER',
  'ORDER_PLACED',
  'TRACKING_ORDER',
  'ERROR',
] as const;

export type AgentState = (typeof AGENT_STATES)[number];

const TRANSITIONS: Record<AgentState, AgentState[]> = {
  IDLE: ['UNDERSTANDING_REQUEST', 'NEEDS_CLARIFICATION', 'SEARCHING', 'TRACKING_ORDER', 'ERROR'],
  UNDERSTANDING_REQUEST: ['NEEDS_CLARIFICATION', 'SEARCHING', 'TRACKING_ORDER', 'ERROR', 'IDLE'],
  NEEDS_CLARIFICATION: ['UNDERSTANDING_REQUEST', 'IDLE', 'ERROR'],
  SEARCHING: ['RECOMMENDING', 'NEEDS_CLARIFICATION', 'ERROR'],
  RECOMMENDING: ['CART_MODIFICATION', 'IDLE', 'SEARCHING', 'ERROR'],
  CART_MODIFICATION: ['PREVIEW_READY', 'RECOMMENDING', 'CART_MODIFICATION', 'ERROR'],
  PREVIEW_READY: ['AWAITING_CONFIRMATION', 'ERROR'],
  AWAITING_CONFIRMATION: ['PLACING_ORDER', 'CART_MODIFICATION', 'IDLE', 'ERROR'],
  PLACING_ORDER: ['ORDER_PLACED', 'ERROR'],
  ORDER_PLACED: ['IDLE', 'TRACKING_ORDER', 'ERROR'],
  TRACKING_ORDER: ['IDLE', 'ERROR'],
  ERROR: ['IDLE', 'UNDERSTANDING_REQUEST'],
};

@Injectable()
export class AgentStateService {
  canTransition(from: AgentState, to: AgentState): boolean {
    return TRANSITIONS[from]?.includes(to) ?? false;
  }

  transition(current: AgentState, next: AgentState): AgentState {
    if (current === next) return current;
    if (!this.canTransition(current, next)) {
      throw new Error(`Invalid agent state transition: ${current} → ${next}`);
    }
    return next;
  }
}
