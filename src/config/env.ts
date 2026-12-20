import { z } from 'zod';

/** An optional variable left empty ("AI_MODEL=") means its default, not '' or 0. */
const emptyAsUnset = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (value) =>
      typeof value === 'string' && value.trim() === '' ? undefined : value,
    schema,
  );

const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'])
    .default('info'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:3000')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  DATABASE_URL: z.url(),

  JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  // Unset on localhost; ".duckman.io.vn" in production so both api. and the Next.js server see the cookie.
  COOKIE_DOMAIN: z
    .string()
    .optional()
    .transform((value) => value || undefined),
  // Optional so the app boots without it; POST /auth/google answers 503 until it is set.
  GOOGLE_CLIENT_ID: z.string().default(''),
  // Comma-separated emails allowed to sign in, case-insensitive. Empty = anyone with a verified Google email.
  AUTH_ALLOWED_EMAILS: z
    .string()
    .default('')
    .transform((value) =>
      value.trim()
        ? value
            .split(',')
            .map((email) => email.trim().toLowerCase())
            .filter(Boolean)
        : null,
    )
    // A value such as "," must stop the boot rather than silently open sign-in to everyone.
    .pipe(z.array(z.email()).min(1).nullable()),

  // "fake" returns sample words without calling anyone; it is ignored in production.
  AI_PROVIDER: emptyAsUnset(z.enum(['anthropic', 'fake']).default('anthropic')),
  // Optional so the app boots without it; the AI routes answer 503 until it is set.
  AI_API_KEY: z
    .string()
    .default('')
    .transform((value) => value.trim()),
  AI_MODEL: emptyAsUnset(z.string().trim().default('claude-haiku-5-5')),
  // Successful calls per user per day; 0 turns the feature off.
  AI_DAILY_LIMIT: emptyAsUnset(
    z.coerce.number().int().nonnegative().default(20),
  ),
  AI_TIMEOUT_SECONDS: emptyAsUnset(
    z.coerce.number().int().min(5).max(280).default(90),
  ),
  AI_MAX_OUTPUT_TOKENS: emptyAsUnset(
    z.coerce.number().int().min(1000).max(20_000).default(16_000),
  ),

  // Most coins study sessions can earn together in one local day.
  DAILY_COIN_CAP: emptyAsUnset(
    z.coerce.number().int().nonnegative().default(2000),
  ),
});

export type Env = z.infer<typeof envSchema>;

// Used by ConfigModule: fail fast at boot with a readable list of bad variables.
export function validateEnv(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    throw new Error(
      `Invalid environment variables:\n${z.prettifyError(result.error)}`,
    );
  }
  return result.data;
}
