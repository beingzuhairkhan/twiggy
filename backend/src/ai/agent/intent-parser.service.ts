import { Injectable } from '@nestjs/common';

export interface ParsedIntent {
  cuisines: string[];
  maxBudgetRupees?: number;
  maxEtaMinutes?: number;
  spiceLevel?: number;
  quantity?: number;
  dishQuery?: string;
  wantsToTrack?: boolean;
  wantsToAddToCart?: boolean;
  wantsToConfirm?: boolean;
  wantsToCancel?: boolean;
  ambiguity: string[];
}

const CUISINE_KEYWORDS = [
  'biryani', 'pizza', 'chinese', 'italian', 'north indian', 'south indian',
  'mughlai', 'thai', 'continental', 'burger', 'dosa', 'paneer', 'sushi',
  'mexican', 'lebanese', 'kebab', 'tandoori', 'chettinad', 'hyderabadi',
  'dessert', 'desserts', 'healthy',
];

/**
 * Deterministic extraction of hard constraints (budget, ETA, spice, quantity).
 * Used to enforce numeric rules in code rather than trusting model output.
 */
@Injectable()
export class IntentParserService {
  parse(message: string): ParsedIntent {
    const text = message.toLowerCase();
    const intent: ParsedIntent = { cuisines: [], ambiguity: [] };

    // Budget: ₹300, rs.300, rupees 300, under 300
    const budgetMatch = text.match(/(?:₹|rs\.?|rupees?\s*|under\s+)(\d[\d,]*)/);
    if (budgetMatch) {
      const value = Number(budgetMatch[1].replace(/,/g, ''));
      if (Number.isFinite(value) && value >= 10 && value <= 1_000_000) {
        intent.maxBudgetRupees = value;
      }
    }

    // ETA: "in 30 minutes", "within 30 min", "arrives in 30"
    const etaMatch = text.match(/(?:in|within|arrives?\s+in)\s+(\d+)\s*(?:minutes?|mins?|m\b)/);
    if (etaMatch) {
      const v = Number(etaMatch[1]);
      if (Number.isFinite(v) && v >= 5 && v <= 180) {
        intent.maxEtaMinutes = v;
      }
    }

    // Spice
    if (/\b(very\s+)?spicy\b|\bspiciest\b/.test(text)) intent.spiceLevel = 3;
    else if (/\bmedium\s+spice\b|\bmedium\s+spicy\b/.test(text)) intent.spiceLevel = 2;
    else if (/\bmild\b/.test(text)) intent.spiceLevel = 1;

    // Quantity words: "make it two", "order 2", "get three"
    const qtyWordMatch = text.match(/\b(?:make it|get|order|add)\s+(one|two|three|four|five|\d+)\b/)
      ?? text.match(/\bfor\s+(one|two|three|four|five|\d+)\b/);
    if (qtyWordMatch) {
      const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
      const raw = qtyWordMatch[1];
      const qty = Number.isFinite(Number(raw)) ? Number(raw) : words[raw];
      if (qty && qty >= 1 && qty <= 10) intent.quantity = qty;
    }

    // Cuisine / dish keywords
    for (const kw of CUISINE_KEYWORDS) {
      if (text.includes(kw)) intent.cuisines.push(kw);
    }

    // Intents
    if (/\b(track|where is my|status of my)\b/.test(text)) intent.wantsToTrack = true;
    if (
      /\b(?:add|put|include)\b[\s\S]{0,80}\b(?:cart|basket)\b/.test(text)
      || /^\s*(?:add|put|include)\s+(?:(?:this|that|a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+)?[a-z][\s\S]{1,120}$/i.test(message)
      || /^\s*(?:please\s+)?(?:order|buy)\b/i.test(message)
      || /\b(?:chahiye|lelo|le\s+lo)\b/i.test(text)
    ) {
      intent.wantsToAddToCart = true;
    }
    if (/\b(yes|confirm|place (the )?order|go ahead|do it|haan|ha)\b/.test(text) && text.length < 120) intent.wantsToConfirm = true;
    if (/\b(cancel)\b/.test(text)) intent.wantsToCancel = true;

    if (/^(?:make it|set it to)\s+(?:one|two|three|four|five|\d+)$/i.test(message.trim())) {
      intent.ambiguity.push('Which existing cart item should I change?');
    }
    // Missing mandatory info for ordering
    if (
      intent.cuisines.length === 0
      && intent.maxBudgetRupees === undefined
      && intent.spiceLevel === undefined
      && /\b(something|anything|food)\b/.test(text)
    ) {
      intent.ambiguity.push('What cuisine would you like?');
    }
    return intent;
  }
}
