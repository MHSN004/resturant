import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  APP_WEB_URL: z.string().url().default('http://localhost:3000'),
  SWAGGER_ENABLED: z.enum(['true', 'false']).default('true'),

  DATABASE_URL: z.string().url(),

  JWT_ACCESS_SECRET: z.string().min(32),
  /** Also the HMAC key for hashing opaque refresh tokens. */
  JWT_REFRESH_SECRET: z.string().min(32),
  /** Signs customer table-session tokens. */
  SESSION_TOKEN_SECRET: z.string().min(32),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(7),
  SESSION_TOKEN_TTL_HOURS: z.coerce.number().int().positive().default(12),

  LOGIN_MAX_FAILURES: z.coerce.number().int().positive().default(5),
  LOGIN_LOCK_MINUTES: z.coerce.number().int().positive().default(15),

  ARGON2_MEMORY_KIB: z.coerce.number().int().min(1024).default(19_456),
  ARGON2_TIME_COST: z.coerce.number().int().min(2).default(2),

  TRIAL_DAYS: z.coerce.number().int().positive().default(14),

  THROTTLE_TTL_MS: z.coerce.number().int().positive().default(60_000),
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(300),
  AUTH_THROTTLE_LIMIT: z.coerce.number().int().positive().default(10),

  PRISMA_TX_MAX_WAIT_MS: z.coerce.number().int().positive().default(5_000),
  PRISMA_TX_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),

  ALLOW_UNSAFE_DB_ROLE: z.enum(['true', 'false']).default('false'),
});

export type Env = z.infer<typeof schema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production') {
    const problems: string[] = [];
    if (env.ALLOW_UNSAFE_DB_ROLE === 'true') problems.push('ALLOW_UNSAFE_DB_ROLE must be false');
    const secrets = [env.JWT_ACCESS_SECRET, env.JWT_REFRESH_SECRET, env.SESSION_TOKEN_SECRET];
    if (new Set(secrets).size !== secrets.length) problems.push('JWT_ACCESS_SECRET, JWT_REFRESH_SECRET and SESSION_TOKEN_SECRET must all differ');
    if (problems.length) throw new Error(`Unsafe production configuration:\n  - ${problems.join('\n  - ')}`);
  }
  return env;
}
