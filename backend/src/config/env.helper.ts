export interface ConfigReader {
  get<T = unknown>(propertyPath: string): T | undefined;
}

export function getEnv(config: ConfigReader | undefined, key: string, fallback = ''): string {
  const configured = config?.get<unknown>(key);
  if (configured !== undefined && configured !== null && String(configured).trim() !== '') {
    return String(configured);
  }
  const environment = process.env[key];
  return environment !== undefined && environment.trim() !== '' ? environment : fallback;
}

export function getEnvNumber(config: ConfigReader | undefined, key: string, fallback = 0): number {
  const value = getEnv(config, key);
  if (!value) return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

export function getEnvBoolean(config: ConfigReader | undefined, key: string, fallback = false): boolean {
  const value = getEnv(config, key).trim().toLowerCase();
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return fallback;
}
