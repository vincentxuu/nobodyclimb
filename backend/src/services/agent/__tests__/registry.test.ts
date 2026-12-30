import { describe, expect, it } from 'vitest'
import { buildAgentBasePrompt } from '../../../utils/ai-prompts'
import { ToolRegistry } from '../registry'
import type { Tool, ToolContext } from '../types'

function makeTool(overrides: Partial<Tool> = {}): Tool {
  return {
    name: 'test_tool',
    tags: ['test'],
    alwaysLoad: true,
    concurrencySafe: true,
    maxResultChars: 1000,
    cacheTTL: 0,
    parameters: { type: 'object', properties: {} },
    prompt: () => 'Test tool description',
    execute: async () => ({}),
    formatResult: () => ({ content: 'result' }),
    ...overrides,
  }
}

describe('ToolRegistry', () => {
  it('registers and retrieves tools', () => {
    const registry = new ToolRegistry()
    const tool = makeTool({ name: 'search_routes' })
    registry.registerTool(tool)
    expect(registry.getTool('search_routes')).toBe(tool)
    expect(registry.getTool('nonexistent')).toBeUndefined()
  })

  it('getTools returns all tools when no tags', () => {
    const registry = new ToolRegistry()
    registry.registerTool(makeTool({ name: 'a', tags: ['retrieval'] }))
    registry.registerTool(makeTool({ name: 'b', tags: ['data'] }))
    registry.registerTool(makeTool({ name: 'c', tags: ['user'] }))
    expect(registry.getTools()).toHaveLength(3)
  })

  it('getTools filters by tags', () => {
    const registry = new ToolRegistry()
    registry.registerTool(makeTool({ name: 'a', tags: ['retrieval'] }))
    registry.registerTool(makeTool({ name: 'b', tags: ['data', 'statistics'] }))
    registry.registerTool(makeTool({ name: 'c', tags: ['user'] }))

    expect(registry.getTools(['retrieval'])).toHaveLength(1)
    expect(registry.getTools(['data'])).toHaveLength(1)
    expect(registry.getTools(['retrieval', 'user'])).toHaveLength(2)
    expect(registry.getTools(['nonexistent'])).toHaveLength(0)
  })

  it('removeTool removes a tool', () => {
    const registry = new ToolRegistry()
    registry.registerTool(makeTool({ name: 'search_routes' }))
    expect(registry.getTools()).toHaveLength(1)
    registry.removeTool('search_routes')
    expect(registry.getTools()).toHaveLength(0)
    expect(registry.getTool('search_routes')).toBeUndefined()
  })

  it('removeTool is safe for nonexistent tools', () => {
    const registry = new ToolRegistry()
    expect(() => registry.removeTool('nonexistent')).not.toThrow()
  })

  it('getToolNames returns all tool names', () => {
    const registry = new ToolRegistry()
    registry.registerTool(makeTool({ name: 'a' }))
    registry.registerTool(makeTool({ name: 'b' }))
    expect(registry.getToolNames()).toEqual(['a', 'b'])
  })

  it('系統僅列出可用名稱，完整工具說明只經模型工具結構傳送一次', () => {
    const registry = new ToolRegistry()
    registry.registerTool(
      makeTool({
        name: 'list_goals',
        prompt: (ctx) => (ctx.userId ? '會員可查看自己的目標' : '請先登入'),
      })
    )
    registry.registerTool(makeTool({ name: 'draft_goal_change', prompt: () => '目標須經本人確認' }))
    expect(registry.toSystemPromptSection()).toBe('list_goals、draft_goal_change')
    const specs = registry.toAPISchema({ userId: 'alice' } as ToolContext)
    expect(specs.map((tool) => tool.description)).toEqual([
      '會員可查看自己的目標',
      '目標須經本人確認',
    ])
    registry.removeTool('draft_goal_change')
    expect(registry.toSystemPromptSection()).toBe('list_goals')
  })
  it('toAPISchema converts to LLM schema format', () => {
    const registry = new ToolRegistry()
    registry.registerTool(
      makeTool({
        name: 'search_routes',
        parameters: {
          type: 'object',
          properties: { query: { type: 'string' } },
          required: ['query'],
        },
        prompt: () => 'Search climbing routes',
      })
    )
    registry.registerTool(
      makeTool({
        name: 'weather',
        parameters: {
          type: 'object',
          properties: { crag: { type: 'string' } },
        },
        prompt: () => 'Check weather',
      })
    )

    const schemas = registry.toAPISchema({} as ToolContext)
    expect(schemas).toHaveLength(2)
    expect(schemas[0]).toEqual({
      name: 'search_routes',
      description: 'Search climbing routes',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
      },
    })
    expect(schemas[1]).toEqual({
      name: 'weather',
      description: 'Check weather',
      parameters: {
        type: 'object',
        properties: { crag: { type: 'string' } },
      },
    })
  })

  it('toAPISchema calls prompt with context', () => {
    const registry = new ToolRegistry()
    const ctx = { userId: 'user-123' } as ToolContext
    registry.registerTool(
      makeTool({
        name: 'user_profile',
        prompt: (c) => (c.userId ? 'Query user profile' : 'User not logged in'),
      })
    )

    const schemas = registry.toAPISchema(ctx)
    expect(schemas[0].description).toBe('Query user profile')

    const anonCtx = { userId: null } as ToolContext
    const anonSchemas = registry.toAPISchema(anonCtx)
    expect(anonSchemas[0].description).toBe('User not logged in')
  })

  it('toAPISchema with tag filter', () => {
    const registry = new ToolRegistry()
    registry.registerTool(makeTool({ name: 'a', tags: ['retrieval'] }))
    registry.registerTool(makeTool({ name: 'b', tags: ['data'] }))
    const schemas = registry.toAPISchema({} as ToolContext, ['retrieval'])
    expect(schemas).toHaveLength(1)
    expect(schemas[0].name).toBe('a')
  })
})

describe('goal draft prompt', () => {
  it('keeps the safety rules and custom format for a standalone draft', () => {
    const prompt = buildAgentBasePrompt(
      'draft_goal_change',
      '目標追蹤',
      '自訂格式',
      '幫我設定今年的攀岩目標，挑戰 5.11b'
    )
    expect(prompt).not.toContain('路線推薦專用格式')
    expect(prompt).toContain('直接呼叫 draft_goal_change')
    expect(prompt).toContain('只有年份就省略 target_date')
    expect(prompt).toContain('自訂格式')
    expect(prompt).toContain('目標追蹤')
    expect(prompt).toContain('不推測能力或保證安全')
    expect(prompt).toContain('排除封閉和不建議攀登的路線')
  })
  it.each([
    undefined,
    '我有什麼目標',
    '幫我起草目標，推薦三條路線',
    '設定目標，順便選一條給我',
    '設定目標，which climb should I try?',
  ])('preserves recommendation formatting for %s', (query) => {
    expect(buildAgentBasePrompt('tools', undefined, undefined, query)).toContain('路線推薦專用格式')
  })
})
