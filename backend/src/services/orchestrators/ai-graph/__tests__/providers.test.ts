import { describe, expect, it, vi } from 'vitest'
import { createProvider, createProviders } from '../providers'

describe('createProvider', () => {
  it('creates CloudflareProvider when provider is cloudflare', () => {
    const provider = createProvider('cloudflare', { AI: {} } as any)
    expect(provider.name).toBe('cloudflare')
  })
  it('throws when OpenAI key missing', () => {
    expect(() => createProvider('openai', {} as any)).toThrow('OPENAI_API_KEY is not set')
  })
  it('creates OpenAIProvider when key is present', () => {
    const provider = createProvider('openai', { OPENAI_API_KEY: 'sk-test' } as any)
    expect(provider.name).toBe('openai')
  })
  it('creates AnthropicProvider when key is present', () => {
    const provider = createProvider('anthropic', { ANTHROPIC_API_KEY: 'ant-test' } as any)
    expect(provider.name).toBe('anthropic')
  })
  it('creates GoogleProvider when key is present', () => {
    const provider = createProvider('google', { GOOGLE_AI_API_KEY: 'gai-test' } as any)
    expect(provider.name).toBe('google')
  })
})

describe('createProviders embedding fallback', () => {
  const env = { ANTHROPIC_API_KEY: 'ant-test', AI: {} } as any

  it('anthropic 不支援 embedding，退回 cloudflare', () => {
    const name = 'anthropic'
    const { llm, embedding } = createProviders({ llmProvider: name }, env)
    expect(llm.name).toBe(name)
    expect(embedding.name).toBe('cloudflare')
  })

  it('EMBEDDING_PROVIDER 明確指定 github 也退回 cloudflare', () => {
    const { embedding } = createProviders(
      { llmProvider: 'anthropic', embeddingProvider: 'github' as never },
      env
    )
    expect(embedding.name).toBe('cloudflare')
  })
})

describe('OpenAI-compatible providers', () => {
  it.each([
    ['openrouter', 'OPENROUTER_API_KEY', 'https://openrouter.ai/api/v1/chat/completions'],
    ['opencode', 'OPENCODE_API_KEY', 'https://opencode.ai/zen/v1/chat/completions'],
  ] as const)('%s uses its own endpoint and Bearer key', async (name, key, url) => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }))
      )
    try {
      expect(() => createProvider(name, {} as any)).toThrow(key)
      const { llm, embedding } = createProviders({ llmProvider: name }, {
        [key]: 'test-key',
        AI: {},
      } as any)
      expect(llm.name).toBe(name)
      expect(embedding.name).toBe('cloudflare')
      const response = await llm.chat([{ role: 'user', content: 'hi' }], { model: 'test-model' })
      expect(response.content).toBe('ok')
      expect(fetchSpy).toHaveBeenCalledWith(
        url,
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: 'Bearer test-key' }),
          body: expect.stringContaining('"model":"test-model"'),
        })
      )
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('accepts the legacy OpenCode Zen key name', () => {
    expect(createProvider('opencode', { OPENCODE_ZEN_API_KEY: 'test' } as any).name).toBe(
      'opencode'
    )
  })
})
