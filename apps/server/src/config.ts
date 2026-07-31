import { z } from 'zod';
import 'dotenv/config';

const booleanish = z
  .enum(['true', 'false', '1', '0', 'yes', 'no'])
  .transform((value) => value === 'true' || value === '1' || value === 'yes');

const configSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  AGENT_API_KEY: z.string().min(8, 'AGENT_API_KEY must be at least 8 characters'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),

  ANTHROPIC_API_KEY: z.string().optional(),
  VISION_MODEL: z.string().default('claude-opus-5'),
  VISION_EFFORT: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('low'),
  VISION_ENABLE_FALLBACKS: booleanish.default('true'),

  RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
  STORE_RAW_SCREENSHOTS: booleanish.default('false'),
});

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  databaseUrl: string;
  agentApiKey: string;
  corsOrigins: string[];
  vision: {
    anthropicApiKey: string | undefined;
    model: string;
    effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
    enableFallbacks: boolean;
  };
  retentionDays: number;
  storeRawScreenshots: boolean;
  version: string;
}

export class ConfigError extends Error {}

/**
 * Parse configuration from an environment-like object. Takes `env` as an argument
 * rather than reading `process.env` directly so tests can build a config without
 * mutating global state.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, version = '0.1.0'): AppConfig {
  // In development an unset AGENT_API_KEY is a papercut, not a security decision:
  // the server is bound to localhost and there is nothing in the DB yet. In
  // production a missing key must fail loudly rather than default to something
  // guessable.
  const withDefaults = { ...env };
  if (!withDefaults.AGENT_API_KEY && withDefaults.NODE_ENV !== 'production') {
    withDefaults.AGENT_API_KEY = 'dev-local-agent-key';
  }

  const parsed = configSchema.safeParse(withDefaults);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`);
    throw new ConfigError(`Invalid configuration:\n${issues.join('\n')}`);
  }

  const raw = parsed.data;

  return {
    nodeEnv: raw.NODE_ENV,
    port: raw.PORT,
    databaseUrl: raw.DATABASE_URL,
    agentApiKey: raw.AGENT_API_KEY,
    corsOrigins: raw.CORS_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    vision: {
      anthropicApiKey: raw.ANTHROPIC_API_KEY?.trim() || undefined,
      model: raw.VISION_MODEL,
      effort: raw.VISION_EFFORT,
      enableFallbacks: raw.VISION_ENABLE_FALLBACKS,
    },
    retentionDays: raw.RETENTION_DAYS,
    storeRawScreenshots: raw.STORE_RAW_SCREENSHOTS,
    version,
  };
}
