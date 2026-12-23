export function normalizeGenieMessage(message: string): string {
  const trimmed = message.trim();
  const match = trimmed.match(/^(add|put|include)\s+(?:(this|that|a|an|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+)?(.+)$/i);
  if (!match) return trimmed;

  const item = match[3].replace(/\s+(?:to|into|in)\s+(?:my\s+)?(?:cart|basket)$/i, "").trim();
  if (!item) return trimmed;
  const quantity = /^(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)$/i.test(match[2] ?? "")
    ? `${match[2]} `
    : "";
  const action = match[1][0].toUpperCase() + match[1].slice(1).toLowerCase();
  return `${action} ${quantity}${item} to my cart`;
}
