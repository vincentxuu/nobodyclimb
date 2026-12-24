import { Env } from '../../../../types'
import { AnthropicProvider } from './anthropic'
import { CloudflareProvider } from './cloudflare'
import { GoogleProvider } from './google'
import { OpenAIProvider } from './openai'
import { AIProvider, ProviderName } from './types'

export interface ProviderConfig {
  /** 主要 LLM provider（chat + streaming） */
  llmProvider: ProviderName
  /** 嵌入向量 provider（embed）；預設與 llmProvider 相同，若不支援 embed 則 fallback 到 cloudflare */
  embeddingProvider?: ProviderName
}

/**
 * 工廠函式：根據 config 和 env 建立 AIProvider 實例。
 * 若 provider 所需的 API key 不存在，拋出明確錯誤。
 */
export function createProvider(name: ProviderName, env: Env): AIProvider {
  switch (name) {
    case 'cloudflare':
    case 'workers-ai':
      return new CloudflareProvider(env.AI)
    case 'openai':
      if (!env.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY is not set')
      return new OpenAIProvider(env.OPENAI_API_KEY)
    case 'openrouter':
      if (!env.OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY is not set')
      return new OpenAIProvider(
        env.OPENROUTER_API_KEY,
        'openrouter/free',
        undefined,
        'https://openrouter.ai/api/v1',
        'openrouter'
      )
    case 'opencode': {
      const key = env.OPENCODE_API_KEY || env.OPENCODE_ZEN_API_KEY
      if (!key) throw new Error('OPENCODE_API_KEY is not set')
      return new OpenAIProvider(
        key,
        'big-pickle',
        undefined,
        'https://opencode.ai/zen/v1',
        'opencode'
      )
    }
    case 'anthropic':
      if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set')
      return new AnthropicProvider(env.ANTHROPIC_API_KEY)
    case 'google':
      if (!env.GOOGLE_AI_API_KEY) throw new Error('GOOGLE_AI_API_KEY is not set')
      return new GoogleProvider(env.GOOGLE_AI_API_KEY)
    default:
      throw new Error(`Unknown provider: ${name}`)
  }
}

/** 不支援 embed 的 provider，embedding 時改用 Cloudflare */
const NO_EMBEDDING_PROVIDERS = new Set<string>(['anthropic', 'openrouter', 'opencode'])

/** 建立主 LLM provider + embedding provider（自動 fallback） */
export function createProviders(
  config: ProviderConfig,
  env: Env
): {
  llm: AIProvider
  embedding: AIProvider
} {
  const llm = createProvider(config.llmProvider, env)
  let embedding: AIProvider
  const embName = config.embeddingProvider ?? config.llmProvider
  try {
    const ep = createProvider(embName, env)
    // Chat-only provider 使用 Cloudflare embedding — fallback 到 cloudflare
    embedding = NO_EMBEDDING_PROVIDERS.has(ep.name) ? new CloudflareProvider(env.AI) : ep
  } catch (err) {
    // embedding provider creation failed (e.g., missing API key for non-cloudflare provider)
    // fall back to Cloudflare embedding to keep the request alive
    console.warn('[providers] embedding provider creation failed, falling back to Cloudflare:', err)
    embedding = new CloudflareProvider(env.AI)
  }
  return { llm, embedding }
}

export * from './types'
