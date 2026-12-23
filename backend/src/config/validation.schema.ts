import * as Joi from 'joi';

export const validationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
  PORT: Joi.number().default(3000),
  API_PREFIX: Joi.string().default('api'),

  MONGODB_URI: Joi.string().required(),
  MONGODB_DB_NAME: Joi.string().default('twiggy'),

  REDIS_URL: Joi.string().uri().optional(),
  REDIS_HOST: Joi.string().optional(),
  REDIS_PORT: Joi.number().optional(),
  REDIS_PASSWORD: Joi.string().optional().allow(''),
  REDIS_KEY_PREFIX: Joi.string().default('twiggy:'),

  JWT_ACCESS_SECRET: Joi.string().min(16).required(),
  JWT_REFRESH_SECRET: Joi.string().min(16).required(),
  JWT_ACCESS_EXPIRES_IN: Joi.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: Joi.string().default('30d'),
  JWT_ISSUER: Joi.string().default('twiggy-genie'),
  JWT_AUDIENCE: Joi.string().default('twiggy-clients'),

  GROQ_API_KEY: Joi.string().optional(),
  GROQ_MODEL: Joi.string().default('llama-3.3-70b-versatile'),
  GROQ_TIMEOUT_MS: Joi.number().default(30000),
  GEMINI_API_KEY: Joi.string().optional(),
  GEMINI_MODEL: Joi.string().default('gemini-3.5-flash-lite'),
  GEMINI_TIMEOUT_MS: Joi.number().default(30000),
  AI_MAX_TOOL_CALLS_PER_TURN: Joi.number().default(8),
  AI_MAX_CONCURRENT_REQUESTS: Joi.number().default(5),
  TAX_RATE_PERCENT: Joi.number().min(0).max(100).default(5),

  SARVAM_API_KEY: Joi.string().optional(),

  MCP_SESSION_TTL: Joi.number().default(3600000),
  MCP_MAX_CONCURRENT_SESSIONS: Joi.number().default(200),

  ORDER_CONFIRMATION_TTL_SECONDS: Joi.number().default(300),
  ORDER_ACCEPT_DELAY_MS: Joi.number().default(15000),
  ORDER_PREPARING_DELAY_MS: Joi.number().default(30000),
  ORDER_DELIVERY_DELAY_MS: Joi.number().default(45000),
  TRAFFIC_BUFFER_MINUTES: Joi.number().integer().min(0).default(0),

  DEFAULT_MAX_BUDGET: Joi.number().default(200000),
  HIGH_VALUE_ORDER_THRESHOLD: Joi.number().default(200000),

  RATE_LIMIT_WINDOW_MS: Joi.number().default(60000),
  RATE_LIMIT_MAX_REQUESTS: Joi.number().default(100),

  MAX_CART_ITEMS: Joi.number().default(25),
  MAX_QUANTITY_PER_DISH: Joi.number().default(10),
  MAX_PAGE_SIZE: Joi.number().default(50),
  DEFAULT_PAGE_SIZE: Joi.number().default(20),
  MAX_CONVERSATION_MESSAGES: Joi.number().default(60),

  EVAL_TOKEN_ENABLED: Joi.string().valid('true', 'false').default('false'),
  EVAL_TOKEN_RATE_LIMIT_PER_HOUR: Joi.number().default(30),
  TWIGGY_DATASET_DIR: Joi.string().optional(),

  LOG_LEVEL: Joi.string().default('info'),
  CORS_ORIGINS: Joi.string().default(''),
});
