import { z } from 'zod'

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  DATABASE_PATH: z.string().min(1).default('./data/surto.db'),
  ALEGRA_EMAIL: z.string().default(''),
  ALEGRA_API_TOKEN: z.string().default(''),
  ALEGRA_DEFAULT_WAREHOUSE_ID: z.string().default('1'),
  ALEGRA_DEFAULT_PRICE_LIST_ID: z.string().default('1'),
  ALEGRA_DEFAULT_TAX_ID: z.string().default(''),
  SEARCH_PROVIDER: z.enum(['serper', 'tavily', 'none']).default('none'),
  SEARCH_API_KEY: z.string().default(''),
  LLM_PROVIDER: z.enum(['none', 'gemini', 'openai']).default('none'),
  LLM_API_KEY: z.string().default(''),
  LLM_MODEL_FAST: z.string().default(''),
  LLM_MODEL_REASONING: z.string().default(''),
  LLM_MODEL_VISION: z.string().default(''),
})

export type ApiEnv = z.infer<typeof EnvSchema>

export function loadEnv(source: Record<string, string | undefined> = process.env): ApiEnv {
  return EnvSchema.parse(source)
}
