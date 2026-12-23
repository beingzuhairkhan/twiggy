import { getEnv, getEnvBoolean, getEnvNumber } from './env.helper';

export interface AppConfig {
  env: string;
  port: number;
  apiPrefix: string;
  corsOrigins: string[];
  logLevel: string;
  mongoUri: string;
  mongoDbName: string;
  redis: { url?: string; host?: string; port?: number; password?: string; keyPrefix: string };
  jwt: {
    accessSecret: string;
    refreshSecret: string;
    accessExpiresIn: string;
    refreshExpiresIn: string;
    issuer: string;
    audience: string;
  };
  ai: {
    groqApiKey?: string;
    groqModel: string;
    groqTimeoutMs: number;
    geminiApiKey?: string;
    geminiModel: string;
    geminiTimeoutMs: number;
    maxToolCallsPerTurn: number;
    maxConcurrentRequests: number;
  };
  sarvamApiKey?: string;
  mcp: {
    sessionTtlMs: number;
    maxConcurrentSessions: number;
  };
  confirmationTtlSeconds: number;
  orderLifecycle: { acceptMs: number; preparingMs: number; deliveryMs: number };
  trafficBufferMinutes: number;
  budget: { defaultMaxBudget: number; highValueThreshold: number };
  rateLimit: { windowMs: number; maxRequests: number };
  limits: {
    maxCartItems: number;
    maxQuantityPerDish: number;
    maxPageSize: number;
    defaultPageSize: number;
    maxConversationMessages: number;
  };
  evalToken: { enabled: boolean; rateLimitPerHour: number };
}

export default function configuration(): AppConfig {
  const list = (value: string): string[] =>
    value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  return {
    env: getEnv(undefined, 'NODE_ENV', 'development'),
    port: getEnvNumber(undefined, 'PORT', 3000),
    apiPrefix: getEnv(undefined, 'API_PREFIX', 'api'),
    corsOrigins: list(getEnv(undefined, 'CORS_ORIGINS')),
    logLevel: getEnv(undefined, 'LOG_LEVEL', 'info'),
    mongoUri: getEnv(undefined, 'MONGODB_URI', 'mongodb://127.0.0.1:27017/twiggy?directConnection=true'),
    mongoDbName: getEnv(undefined, 'MONGODB_DB_NAME', 'twiggy'),
    redis: {
      url: getEnv(undefined, 'REDIS_URL'),
      host: getEnv(undefined, 'REDIS_HOST'),
      port: getEnvNumber(undefined, 'REDIS_PORT', 6379),
      password: getEnv(undefined, 'REDIS_PASSWORD'),
      keyPrefix: getEnv(undefined, 'REDIS_KEY_PREFIX', 'twiggy:'),
    },
    jwt: {
      accessSecret: getEnv(undefined, 'JWT_ACCESS_SECRET'),
      refreshSecret: getEnv(undefined, 'JWT_REFRESH_SECRET'),
      accessExpiresIn: getEnv(undefined, 'JWT_ACCESS_EXPIRES_IN', '15m'),
      refreshExpiresIn: getEnv(undefined, 'JWT_REFRESH_EXPIRES_IN', '30d'),
      issuer: getEnv(undefined, 'JWT_ISSUER', 'twiggy-genie'),
      audience: getEnv(undefined, 'JWT_AUDIENCE', 'twiggy-clients'),
    },
    ai: {
      groqApiKey: getEnv(undefined, 'GROQ_API_KEY'),
      groqModel: getEnv(undefined, 'GROQ_MODEL', 'llama-3.3-70b-versatile'),
      groqTimeoutMs: getEnvNumber(undefined, 'GROQ_TIMEOUT_MS', 30000),
      geminiApiKey: getEnv(undefined, 'GEMINI_API_KEY'),
      geminiModel: getEnv(undefined, 'GEMINI_MODEL', 'gemini-3.5-flash-lite'),
      geminiTimeoutMs: getEnvNumber(undefined, 'GEMINI_TIMEOUT_MS', 30000),
      maxToolCallsPerTurn: getEnvNumber(undefined, 'AI_MAX_TOOL_CALLS_PER_TURN', 8),
      maxConcurrentRequests: getEnvNumber(undefined, 'AI_MAX_CONCURRENT_REQUESTS', 5),
    },
    sarvamApiKey: getEnv(undefined, 'SARVAM_API_KEY'),
    mcp: {
      sessionTtlMs: getEnvNumber(undefined, 'MCP_SESSION_TTL', 3600000),
      maxConcurrentSessions: getEnvNumber(undefined, 'MCP_MAX_CONCURRENT_SESSIONS', 200),
    },
    confirmationTtlSeconds: getEnvNumber(undefined, 'ORDER_CONFIRMATION_TTL_SECONDS', 300),
    orderLifecycle: {
      acceptMs: getEnvNumber(undefined, 'ORDER_ACCEPT_DELAY_MS', 15000),
      preparingMs: getEnvNumber(undefined, 'ORDER_PREPARING_DELAY_MS', 30000),
      deliveryMs: getEnvNumber(undefined, 'ORDER_DELIVERY_DELAY_MS', 45000),
    },
    trafficBufferMinutes: getEnvNumber(undefined, 'TRAFFIC_BUFFER_MINUTES', 0),
    budget: {
      defaultMaxBudget: getEnvNumber(undefined, 'DEFAULT_MAX_BUDGET', 200000),
      highValueThreshold: getEnvNumber(undefined, 'HIGH_VALUE_ORDER_THRESHOLD', 200000),
    },
    rateLimit: {
      windowMs: getEnvNumber(undefined, 'RATE_LIMIT_WINDOW_MS', 60000),
      maxRequests: getEnvNumber(undefined, 'RATE_LIMIT_MAX_REQUESTS', 100),
    },
    limits: {
      maxCartItems: getEnvNumber(undefined, 'MAX_CART_ITEMS', 25),
      maxQuantityPerDish: getEnvNumber(undefined, 'MAX_QUANTITY_PER_DISH', 10),
      maxPageSize: getEnvNumber(undefined, 'MAX_PAGE_SIZE', 50),
      defaultPageSize: getEnvNumber(undefined, 'DEFAULT_PAGE_SIZE', 20),
      maxConversationMessages: getEnvNumber(undefined, 'MAX_CONVERSATION_MESSAGES', 60),
    },
    evalToken: {
      enabled: getEnvBoolean(undefined, 'EVAL_TOKEN_ENABLED'),
      rateLimitPerHour: getEnvNumber(undefined, 'EVAL_TOKEN_RATE_LIMIT_PER_HOUR', 30),
    },
  };
}
