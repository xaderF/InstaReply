import { config } from "dotenv";
import { z } from "zod";

config();

/** "none": no AI calls; messages no rule answers get a holding reply and wait for review. */
export const LLM_PROVIDERS = ["openai", "anthropic", "none"] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

const envSchema = z
  .object({
    NODE_ENV: z.string().default("development"),
    PORT: z.coerce.number().default(3000),
    DATABASE_URL: z.string().min(1),
    APP_SECRET: z.string().min(1),
    META_VERIFY_TOKEN: z.string().min(1),
    META_ACCESS_TOKEN: z.string().default(""),
    META_IG_BUSINESS_ACCOUNT_ID: z.string().default(""),
    META_APP_ID: z.string().default(""),
    META_APP_SECRET: z.string().default(""),
    META_APP_REDIRECT_URI: z.string().default(""),
    ADMIN_PASSWORD: z.string().min(8, "ADMIN_PASSWORD must be at least 8 characters"),
    SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
    TOKEN_ENCRYPTION_KEY: z
      .string()
      .refine(
        (value) => Buffer.from(value, "base64").length === 32,
        "TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32)"
      ),
    // Public demo: one-click sign-in, Instagram sends stubbed out, account settings locked,
    // demo data reloaded every DEMO_RESET_HOURS (0 = never).
    DEMO_MODE: z
      .enum(["true", "false", "1", "0", ""])
      .default("false")
      .transform((value) => value === "true" || value === "1"),
    DEMO_RESET_HOURS: z.coerce
      .number()
      .min(0)
      .max(24 * 7)
      .default(6),
    // "postgres": durable jobs with retries (default). "memory": lost on restart; for tests.
    // Lets a scraper read GET /metrics with "Authorization: Bearer <token>". Optional.
    METRICS_TOKEN: z.string().default(""),
    QUEUE_DRIVER: z.enum(["postgres", "memory"]).default("postgres"),
    LLM_PROVIDER: z.enum(LLM_PROVIDERS).default("openai"),
    OPENAI_API_KEY: z.string().default(""),
    OPENAI_MODEL: z.string().default("gpt-4.1-mini"),
    ANTHROPIC_API_KEY: z.string().default(""),
    ANTHROPIC_MODEL: z.string().default("claude-opus-5-5"),
    // Optional, for the analytics page's spend estimate: USD per million tokens, from your
    // provider's pricing page. Leave unset (0) to show token counts only.
    LLM_PRICE_INPUT_PER_MTOK: z.coerce.number().min(0).default(0),
    LLM_PRICE_OUTPUT_PER_MTOK: z.coerce.number().min(0).default(0),
    LLM_PRICE_CACHE_READ_PER_MTOK: z.coerce.number().min(0).default(0),
    LLM_PRICE_CACHE_WRITE_PER_MTOK: z.coerce.number().min(0).default(0)
  })
  .superRefine((value, ctx) => {
    if (value.LLM_PROVIDER === "openai" && !value.OPENAI_API_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["OPENAI_API_KEY"],
        message: "OPENAI_API_KEY is required when LLM_PROVIDER=openai"
      });
    }
    if (value.LLM_PROVIDER === "anthropic" && !value.ANTHROPIC_API_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["ANTHROPIC_API_KEY"],
        message: "ANTHROPIC_API_KEY is required when LLM_PROVIDER=anthropic"
      });
    }
  });

export type Env = {
  isProduction: boolean;
  /** Public demo deployment (see DEMO_MODE). */
  demoMode: boolean;
  /** Hours between demo data reloads; 0 = never. */
  demoResetHours: number;
  /** Where background jobs are kept (see QUEUE_DRIVER). */
  queueDriver: "postgres" | "memory";
  /** Bearer token for GET /metrics; empty: signed-in sessions only. */
  metricsToken: string;
  port: number;
  databaseUrl: string;
  appSecret: string;
  metaVerifyToken: string;
  metaAccessToken: string;
  metaIgBusinessAccountId: string;
  metaAppId: string;
  metaAppSecret: string;
  metaAppRedirectUri: string;
  adminPassword: string;
  sessionSecret: string;
  /** 32-byte AES-256-GCM key used to encrypt stored access tokens. */
  tokenEncryptionKey: Buffer;
  llmProvider: LlmProvider;
  openaiApiKey: string;
  openaiModel: string;
  anthropicApiKey: string;
  anthropicModel: string;
  /** USD per million tokens, or null when no prices are set. */
  llmPrices: LlmPrices | null;
};

export type LlmPrices = { input: number; output: number; cacheRead: number; cacheWrite: number };

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.parse(source);

  return {
    isProduction: parsed.NODE_ENV === "production",
    demoMode: parsed.DEMO_MODE,
    demoResetHours: parsed.DEMO_RESET_HOURS,
    queueDriver: parsed.QUEUE_DRIVER,
    metricsToken: parsed.METRICS_TOKEN,
    port: parsed.PORT,
    databaseUrl: parsed.DATABASE_URL,
    appSecret: parsed.APP_SECRET,
    metaVerifyToken: parsed.META_VERIFY_TOKEN,
    metaAccessToken: parsed.META_ACCESS_TOKEN,
    metaIgBusinessAccountId: parsed.META_IG_BUSINESS_ACCOUNT_ID,
    metaAppId: parsed.META_APP_ID,
    metaAppSecret: parsed.META_APP_SECRET,
    metaAppRedirectUri: parsed.META_APP_REDIRECT_URI,
    adminPassword: parsed.ADMIN_PASSWORD,
    sessionSecret: parsed.SESSION_SECRET,
    tokenEncryptionKey: Buffer.from(parsed.TOKEN_ENCRYPTION_KEY, "base64"),
    llmProvider: parsed.LLM_PROVIDER,
    openaiApiKey: parsed.OPENAI_API_KEY,
    openaiModel: parsed.OPENAI_MODEL,
    anthropicApiKey: parsed.ANTHROPIC_API_KEY,
    anthropicModel: parsed.ANTHROPIC_MODEL,
    llmPrices:
      parsed.LLM_PRICE_INPUT_PER_MTOK > 0 || parsed.LLM_PRICE_OUTPUT_PER_MTOK > 0
        ? {
            input: parsed.LLM_PRICE_INPUT_PER_MTOK,
            output: parsed.LLM_PRICE_OUTPUT_PER_MTOK,
            cacheRead: parsed.LLM_PRICE_CACHE_READ_PER_MTOK,
            cacheWrite: parsed.LLM_PRICE_CACHE_WRITE_PER_MTOK
          }
        : null
  };
}
