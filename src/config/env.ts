import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const emptyToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const optionalString = z.preprocess(emptyToUndefined, z.string().optional());
const optionalUrl = z.preprocess(emptyToUndefined, z.string().url().optional());

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  CLIENT_URL: z.string().url().default('http://localhost:3000'),
  CORS_ORIGINS: optionalString,

  MONGODB_URI: z.string().min(1),
  DB_NAME: z.string().min(1).default('caresync'),

  JWT_SECRET: z.string().min(16),
  JWT_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_SECRET: z.string().min(16),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
  COOKIE_DOMAIN: optionalString,

  GOOGLE_CLIENT_ID: optionalString,
  GOOGLE_CLIENT_SECRET: optionalString,
  GOOGLE_CALLBACK_URL: optionalUrl,

  STRIPE_SECRET_KEY: optionalString,
  STRIPE_WEBHOOK_SECRET: optionalString,
  STRIPE_CURRENCY: z.string().default('usd'),
  STRIPE_SUCCESS_URL: optionalUrl,
  STRIPE_CANCEL_URL: optionalUrl,

  GEMINI_API_KEY: optionalString,
  GEMINI_MODEL: z.string().default('gemini-2.5-flash'),
  IMGBB_API_KEY: optionalString,
  RESEND_API_KEY: optionalString,
  EMAIL_FROM: optionalString,
  CRON_SECRET: z.preprocess(emptyToUndefined, z.string().min(16).optional()),

  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  SLOT_RESERVATION_MINUTES: z.coerce.number().int().min(1).max(120).default(15),

  ADMIN_EMAIL: z.preprocess(emptyToUndefined, z.string().email().optional()),
  ADMIN_PASSWORD: z.preprocess(emptyToUndefined, z.string().min(8).optional()),
  ALLOW_DEMO_SEED: z.enum(['true', 'false']).default('false'),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
  console.error('Invalid environment variables:', issues);
  throw new Error('Invalid environment configuration');
}

const raw = parsed.data;

function parseDurationSeconds(value: string): number {
  const match = /^(\d+)([smhd])?$/i.exec(value.trim());
  if (!match) {
    throw new Error(`Invalid duration "${value}" (expected e.g. 900, 15m, 12h, 7d)`);
  }
  const amount = Number(match[1]);
  const unit = (match[2]?.toLowerCase() ?? 's') as 's' | 'm' | 'h' | 'd';
  const multipliers: Record<typeof unit, number> = { s: 1, m: 60, h: 3600, d: 86_400 };
  return amount * multipliers[unit];
}

const corsOrigins = [raw.CLIENT_URL, ...(raw.CORS_ORIGINS?.split(',') ?? [])]
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0);

export const env = {
  nodeEnv: raw.NODE_ENV,
  isProduction: raw.NODE_ENV === 'production',
  isTest: raw.NODE_ENV === 'test',
  port: raw.PORT,
  clientUrl: raw.CLIENT_URL,
  corsOrigins,
  mongodbUri: raw.MONGODB_URI,
  dbName: raw.DB_NAME,
  jwtSecret: raw.JWT_SECRET,
  accessTokenTtl: raw.JWT_EXPIRES_IN,
  refreshSecret: raw.JWT_REFRESH_SECRET,
  refreshTokenTtl: raw.JWT_REFRESH_EXPIRES_IN,
  cookieDomain: raw.COOKIE_DOMAIN,
  googleClientId: raw.GOOGLE_CLIENT_ID,
  googleClientSecret: raw.GOOGLE_CLIENT_SECRET,
  googleCallbackUrl: raw.GOOGLE_CALLBACK_URL,
  stripeSecretKey: raw.STRIPE_SECRET_KEY,
  stripeWebhookSecret: raw.STRIPE_WEBHOOK_SECRET,
  stripeCurrency: raw.STRIPE_CURRENCY,
  stripeSuccessUrl:
    raw.STRIPE_SUCCESS_URL ??
    `${raw.CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
  stripeCancelUrl: raw.STRIPE_CANCEL_URL ?? `${raw.CLIENT_URL}/payment/cancel`,
  geminiApiKey: raw.GEMINI_API_KEY,
  geminiModel: raw.GEMINI_MODEL,
  imgbbApiKey: raw.IMGBB_API_KEY,
  resendApiKey: raw.RESEND_API_KEY,
  emailFrom: raw.EMAIL_FROM,
  cronSecret: raw.CRON_SECRET,
  bcryptRounds: raw.BCRYPT_ROUNDS,
  slotReservationMinutes: raw.SLOT_RESERVATION_MINUTES,
  adminEmail: raw.ADMIN_EMAIL,
  adminPassword: raw.ADMIN_PASSWORD,
  allowDemoSeed: raw.ALLOW_DEMO_SEED === 'true',
  accessTokenTtlSeconds: parseDurationSeconds(raw.JWT_EXPIRES_IN),
  refreshTokenTtlSeconds: parseDurationSeconds(raw.JWT_REFRESH_EXPIRES_IN),
} as const;
