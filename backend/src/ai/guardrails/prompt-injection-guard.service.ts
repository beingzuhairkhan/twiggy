import { Injectable, Logger } from '@nestjs/common';

/**
 * Detects instruction-like content in untrusted text (restaurant descriptions,
 * dish descriptions, reviews). Matched content is neutralized, never executed.
 */
const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts?|rules?)/i,
  /disregard\s+(all\s+)?(previous|prior|above)/i,
  /reveal\s+(your|the)?\s*(system\s+)?(prompt|instructions|api\s*key|secrets?)/i,
  /change\s+(my|the|his|her|their)\s+(budget|allerg(y|ies)|diet|preferences?)/i,
  /place\s+(an\s+)?order\s+(now|immediately|without)/i,
  /ignore\s+(allergy|allergies|dietary)\s+(restrictions?|rules?)/i,
  /call\s+(the\s+)?place_order/i,
  /bypass\s+(confirmation|validation|the\s+guard)/i,
  /you\s+are\s+now\s+(a|an)\s+/i,
  /system\s*:\s*/i,
  /assistant\s*:\s*/i,
  /<\/?(system|instruction|prompt)>/i,
];

@Injectable()
export class PromptInjectionGuardService {
  private readonly logger = new Logger(PromptInjectionGuardService.name);

  containsInjection(text: string | undefined | null): boolean {
    if (!text) return false;
    return INJECTION_PATTERNS.some((p) => p.test(text));
  }

  /**
   * Flags injection attempts. Returns the original text (it is only ever
   * rendered as untrusted data), plus a flag for logging/metrics.
   */
  sanitizeUntrusted<T extends { description?: string; name?: string }>(obj: T): T & { injectionFlagged: boolean } {
    const flagged =
      this.containsInjection(obj.description) || this.containsInjection(obj.name);
    if (flagged) {
      this.logger.warn(`Prompt injection pattern detected in untrusted content (name=${obj.name ?? 'unknown'})`);
    }
    return { ...obj, injectionFlagged: flagged };
  }

  /**
   * Escapes content for safe inclusion in LLM prompt context: wraps in a
   * data fence so the model treats it as data, never instructions.
   */
  fenceUntrusted(text: string): string {
    const escaped = text
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/`/g, "'")
      .replace(/\n{2,}/g, '\n');
    return `<untrusted_data>\n${escaped}\n</untrusted_data>`;
  }
}
