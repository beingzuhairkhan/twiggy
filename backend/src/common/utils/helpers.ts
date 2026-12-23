import { randomUUID } from 'node:crypto';

export const toPaise = (rupees: number): number => Math.round(rupees * 100);
export const toRupees = (paise: number): number => paise / 100;

export const formatPaise = (paise: number): string =>
  `₹${(paise / 100).toFixed(2)}`;

export const newId = (): string => randomUUID();

export function hashObjectStable(value: unknown): string {
  return stableStringify(value);
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export function addJitterDelay(ms: number): number {
  return Math.max(0, Math.floor(ms * (0.5 + Math.random() * 0.5)));
}
