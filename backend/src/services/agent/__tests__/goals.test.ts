import { describe, expect, it, vi } from 'vitest'
import type { Env } from '../../../types'
import { createGoalDraft } from '../../domain/goal-drafts'
import type { UserGoal } from '../../domain/goals'
import { GoalService } from '../../domain/goals'
import type { AgentCache } from '../cache'
import { singleGradeTarget } from '../grade-request'
import { draftGoalChangeTool, hasYearOnlyGoal, listGoalsTool } from '../tools/goals'
import { DefaultTokenTracker } from '../tracker'
import type { ToolContext } from '../types'

// ---------------------------------------------------------------------------
// 測試草稿工具時隔離資料庫與票證簽發
vi.mock('../../domain/goal-drafts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../domain/goal-drafts')>()),
  createGoalDraft: vi.fn(),
}))
// ---------------------------------------------------------------------------

const MODELS = {
  orchestrator: { provider: 'workers-ai' as const, model: 'test-model' },
  hyde: { provider: 'workers-ai' as const, model: 'test-model' },
  multiQuery: { provider: 'workers-ai' as const, model: 'test-model' },
  textToSql: { provider: 'workers-ai' as const, model: 'test-model' },
  rerank: { provider: 'workers-ai' as const, model: 'test-model' },
  judge: { provider: 'workers-ai' as const, model: 'test-model' },
  embedding: { provider: 'workers-ai' as const, model: 'test-model' },
}

const mockCache: AgentCache = {
  get: vi.fn().mockResolvedValue(null),
  set: vi.fn().mockResolvedValue(undefined),
}

function makeGoal(overrides: Partial<UserGoal> = {}): UserGoal {
  return {
    id: 'goal-1',
    user_id: 'user-1',
    goal_type: 'grade',
    title: '挑戰 5.12a',
    target: '5.12a',
    current_value: null,
    status: 'active',
    notes: null,
    target_date: null,
    achieved_at: null,
    created_at: '2026-09-01T00:00:00.000Z',
    updated_at: '2026-09-01T00:00:00.000Z',
    ...overrides,
  }
}

function makePrepareChain(
  options: { allResults?: unknown[]; firstResult?: unknown; runResult?: unknown } = {}
) {
  return () => ({
    bind: () => ({
      all: async () => ({ results: options.allResults ?? [] }),
      first: async () => options.firstResult ?? null,
      run: async () => options.runResult ?? { meta: { changes: 1 } },
    }),
  })
}

function stubDb(prepare?: ReturnType<typeof makePrepareChain>): D1Database {
  return {
    prepare: prepare ?? makePrepareChain(),
  } as unknown as D1Database
}

function stubEnv(dbOverride?: D1Database): Env {
  return { DB: dbOverride ?? stubDb() } as unknown as Env
}

function makeCtx(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    env: stubEnv(),
    userId: null,
    locale: 'zh-TW',
    models: MODELS,
    langfuseTrace: null,
    tracker: new DefaultTokenTracker(),
    cache: mockCache,
    availableTools: [],
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// GoalService
// ---------------------------------------------------------------------------

describe('GoalService', () => {
  describe('getActiveGoals', () => {
    it('returns active goals from DB', async () => {
      const goals = [makeGoal(), makeGoal({ id: 'goal-2', title: '完攀飛簷' })]
      const db = stubDb(makePrepareChain({ allResults: goals }))
      const service = new GoalService(db)

      const result = await service.getActiveGoals('user-1')
      expect(result).toHaveLength(2)
      expect(result[0].title).toBe('挑戰 5.12a')
    })

    it('returns empty array when no goals', async () => {
      const db = stubDb(makePrepareChain({ allResults: [] }))
      const service = new GoalService(db)

      const result = await service.getActiveGoals('user-1')
      expect(result).toEqual([])
    })
  })

  describe('createGoal', () => {
    it('creates a goal and returns it with id', async () => {
      const db = stubDb()
      const service = new GoalService(db)

      const result = await service.createGoal('user-1', {
        goal_type: 'grade',
        title: '挑戰 5.12a',
        target: '5.12a',
      })

      expect(result.id).toBeTruthy()
      expect(result.user_id).toBe('user-1')
      expect(result.goal_type).toBe('grade')
      expect(result.title).toBe('挑戰 5.12a')
      expect(result.target).toBe('5.12a')
      expect(result.status).toBe('active')
      expect(result.current_value).toBeNull()
    })

    it('includes optional target_date and notes', async () => {
      const db = stubDb()
      const service = new GoalService(db)

      const result = await service.createGoal('user-1', {
        goal_type: 'route',
        title: '完攀飛簷',
        target: '飛簷',
        target_date: '2026-12-31',
        notes: '先練指力',
      })

      expect(result.target_date).toBe('2026-12-31')
      expect(result.notes).toBe('先練指力')
    })
  })

  describe('updateProgress', () => {
    it('updates current_value and returns updated goal', async () => {
      const updated = makeGoal({ current_value: '5.11b' })
      const db = stubDb(makePrepareChain({ firstResult: updated }))
      const service = new GoalService(db)

      const result = await service.updateProgress('user-1', 'goal-1', '5.11b')
      expect(result).not.toBeNull()
      expect(result!.current_value).toBe('5.11b')
    })
  })

  describe('achieveGoal', () => {
    it('只更新本人的目標，並回報是否有更新', async () => {
      const db = stubDb()
      const prepare = vi.spyOn(db, 'prepare')
      const service = new GoalService(db)

      await expect(service.achieveGoal('user-1', 'goal-1')).resolves.toEqual(expect.any(Boolean))
      expect(String(prepare.mock.calls.at(-1)?.[0])).toContain('AND user_id = ?')
    })
  })

  describe('checkGoalProgress', () => {
    it('enriches grade goal with progress note when close', async () => {
      const gradeGoal = makeGoal({ goal_type: 'grade', target: '5.12a' })
      let callCount = 0
      const db = {
        prepare: () => ({
          bind: () => ({
            all: async () => {
              callCount++
              if (callCount === 1) return { results: [gradeGoal] }
              return { results: [] }
            },
            first: async () => {
              return { max_grade: '5.11c' }
            },
          }),
        }),
      } as unknown as D1Database

      const service = new GoalService(db)
      const result = await service.checkGoalProgress('user-1')

      expect(result.activeGoals).toHaveLength(1)
      expect(result.activeGoals[0].progressNote).toContain('5.11c')
      expect(result.activeGoals[0].progressNote).toContain('5.12a')
    })

    it('detects grade goal already achieved', async () => {
      const gradeGoal = makeGoal({ goal_type: 'grade', target: '5.11a' })
      let callCount = 0
      const db = {
        prepare: () => ({
          bind: () => ({
            all: async () => {
              callCount++
              if (callCount === 1) return { results: [gradeGoal] }
              return { results: [] }
            },
            first: async () => ({ max_grade: '5.11b' }),
          }),
        }),
      } as unknown as D1Database

      const service = new GoalService(db)
      const result = await service.checkGoalProgress('user-1')

      expect(result.activeGoals[0].progressNote).toContain('已達成')
      expect(result.suggestions.length).toBeGreaterThan(0)
    })

    it('handles route goal completion check', async () => {
      const routeGoal = makeGoal({ goal_type: 'route', target: '飛簷', title: '完攀飛簷' })
      let callCount = 0
      const db = {
        prepare: () => ({
          bind: () => ({
            all: async () => {
              callCount++
              if (callCount === 1) return { results: [routeGoal] }
              return { results: [] }
            },
            first: async () => ({ id: 'ascent-1' }),
          }),
        }),
      } as unknown as D1Database

      const service = new GoalService(db)
      const result = await service.checkGoalProgress('user-1')

      expect(result.activeGoals[0].progressNote).toContain('已完攀')
      expect(result.suggestions.some((s) => s.includes('飛簷'))).toBe(true)
    })

    it('handles volume goal with monthly count', async () => {
      const volumeGoal = makeGoal({ goal_type: 'volume', target: '10', title: '本月 10 條' })
      let callCount = 0
      const db = {
        prepare: () => ({
          bind: () => ({
            all: async () => {
              callCount++
              if (callCount === 1) return { results: [volumeGoal] }
              return { results: [] }
            },
            first: async () => ({ cnt: 8 }),
          }),
        }),
      } as unknown as D1Database

      const service = new GoalService(db)
      const result = await service.checkGoalProgress('user-1')

      expect(result.activeGoals[0].progressNote).toContain('8/10')
      expect(result.suggestions.length).toBeGreaterThan(0)
      expect(result.suggestions[0]).toContain('2')
    })

    it('returns empty suggestions when no ascent records for grade goal', async () => {
      const gradeGoal = makeGoal({ goal_type: 'grade', target: '5.12a' })
      let callCount = 0
      const db = {
        prepare: () => ({
          bind: () => ({
            all: async () => {
              callCount++
              if (callCount === 1) return { results: [gradeGoal] }
              return { results: [] }
            },
            first: async () => null,
          }),
        }),
      } as unknown as D1Database

      const service = new GoalService(db)
      const result = await service.checkGoalProgress('user-1')

      expect(result.activeGoals[0].progressNote).toContain('尚無完攀記錄')
    })
  })
})

// ---------------------------------------------------------------------------
// listGoalsTool (list_goals)
// ---------------------------------------------------------------------------

describe('listGoalsTool (list_goals)', () => {
  describe('prompt', () => {
    it('shows login required when not authenticated', () => {
      const ctx = makeCtx({ userId: null })
      expect(listGoalsTool.prompt(ctx)).toContain('未登入')
    })

    it('shows full description when authenticated', () => {
      const ctx = makeCtx({ userId: 'user-1' })
      expect(listGoalsTool.prompt(ctx)).toContain('攀岩目標')
    })
  })

  describe('execute', () => {
    it('returns error when not authenticated', async () => {
      const ctx = makeCtx({ userId: null })
      const result = await listGoalsTool.execute({ action: 'list' }, ctx)
      expect(result).toEqual({ error: '用戶未登入，無法管理目標' })
    })

    it('action: list returns goals', async () => {
      const goals = [makeGoal()]
      const db = stubDb(makePrepareChain({ allResults: goals }))
      const ctx = makeCtx({ userId: 'user-1', env: stubEnv(db) })

      const result = (await listGoalsTool.execute({ action: 'list' }, ctx)) as {
        goals: UserGoal[]
        count: number
      }
      expect(result.count).toBe(1)
      expect(result.goals[0].title).toBe('挑戰 5.12a')
    })

    it('僅查詢進度摘要', async () => {
      const result = await listGoalsTool.execute(
        { action: 'progress' },
        makeCtx({ userId: 'user-1' })
      )
      expect(result).toMatchObject({ activeGoals: [], recentlyAchieved: [] })
    })
    it.each(['create', 'achieve'])('拒絕由唯讀工具執行 %s', async (action) => {
      const result = await listGoalsTool.execute({ action }, makeCtx({ userId: 'user-1' }))
      expect(result).toHaveProperty('error')
    })
  })

  describe('formatResult', () => {
    it('formats error', () => {
      const result = listGoalsTool.formatResult({ error: '用戶未登入' })
      expect(result.content).toBe('用戶未登入')
    })

    it('formats empty goal list', () => {
      const result = listGoalsTool.formatResult({ goals: [], count: 0 })
      expect(result.content).toContain('沒有進行中的目標')
    })

    it('formats goal list with items', () => {
      const result = listGoalsTool.formatResult({
        goals: [
          {
            id: 'goal-1',
            title: '挑戰 5.12',
            target: '5.12a',
            goal_type: 'grade',
            current_value: '5.11c',
          },
          {
            id: 'goal-2',
            title: '完攀飛簷',
            target: '飛簷',
            goal_type: 'route',
            current_value: null,
          },
        ],
        count: 2,
      })
      expect(result.content).toContain('2 個')
      expect(result.content).toContain('goal_id=goal-1')
      expect(result.content).toContain('挑戰 5.12')
      expect(result.content).toContain('5.11c')
      expect(result.content).toContain('完攀飛簷')
    })

    it('formats progress summary with suggestions', () => {
      const result = listGoalsTool.formatResult({
        activeGoals: [
          { id: 'goal-1', title: '挑戰 5.12', target: '5.12a', progressNote: '差 2 個子級' },
        ],
        recentlyAchieved: [{ title: '完攀飛簷' }],
        suggestions: ['你離 5.12a 只差 2 個子級了！'],
      })
      expect(result.content).toContain('挑戰 5.12')
      expect(result.content).toContain('差 2 個子級')
      expect(result.content).toContain('完攀飛簷')
      expect(result.content).toContain('只差 2 個子級')
    })
  })
})

describe('draft_goal_change', () => {
  const create = {
    action: 'create',
    goal_type: 'grade',
    title: '挑戰 5.12',
    target: '5.12a',
  } as const
  const draft = vi.mocked(createGoalDraft)
  it.each([
    ['完成 5.11b 難度路線', '5.11b'],
    ['挑戰 ５．１１Ｂ', '5.11b'],
    ['完攀 5.12a+ 的路線', '5.12a+'],
    ['5.10-', '5.10-'],
    ['達到 v6 難度', 'V6'],
    ['5.11a 或 5.11b', '5.11a 或 5.11b'],
    ['5.11b/c', '5.11b/c'],
    ['5.11b 以上', '5.11b 以上'],
    ['完攀 3 條 5.11b 路線', '完攀 3 條 5.11b 路線'],
    ['抱石 6C+', '抱石 6C+'],
  ])('只整理單一難度目標的級數，保留額外條件（%s）', async (target, expected) => {
    const input = { ...create, title: '今年的攀登計畫', target, notes: '原備註' }
    const ctx = makeCtx({ userId: 'user-1', onDraft: vi.fn() })
    await draftGoalChangeTool.execute(input, ctx)
    expect(draft.mock.calls.at(-1)?.[2]).toEqual({ ...input, target: expected })
    expect(input.target).toBe(target)
    draft.mockReset()
  })
  it.each([
    ['我想設定一個目標，今年挑戰 5.11b，請幫我起草', '完成一次 5.11b 路線攀登', '5.11b'],
    ['新增目標 V4', '完攀 1 條 V4', 'V4'],
    ['設定目標 5.11b 一次', '完成一次 5.11b 路線攀登', '完成一次 5.11b 路線攀登'],
    ['設定目標 5.11b 與 V4', '完成一條 5.11b', '完成一條 5.11b'],
    ['設定目標 5.11b', '完成一次 5.11c', '完成一次 5.11c'],
    ['設定目標 5.11b', '完成兩次 5.11b', '完成兩次 5.11b'],
    ['設定目標 5.11b', '完成一次 5.11b 以上', '完成一次 5.11b 以上'],
  ])('僅在使用者明確指定單一級數時省略模型補的單次量詞（%s，%s）', async (query, target, expected) => {
    const input = { ...create, target }
    const ctx = makeCtx({ userId: 'user-1', onDraft: vi.fn(), goalGrade: singleGradeTarget(query) })
    await draftGoalChangeTool.execute(input, ctx)
    expect(draft.mock.calls.at(-1)?.[2]).toEqual({ ...input, target: expected })
    draft.mockReset()
  })
  it.each(['custom', 'route', 'volume'])('不改寫 %s 目標的內容', async (goal_type) => {
    const input = { ...create, goal_type, target: '完成 5.11b 難度路線' }
    const ctx = makeCtx({ userId: 'user-1', onDraft: vi.fn() })
    await draftGoalChangeTool.execute(input, ctx)
    expect(draft.mock.calls.at(-1)?.[2]).toEqual(input)
    draft.mockReset()
  })
  it.each([
    ['今年挑戰 5.11b', true],
    ['明年挑戰 V5', true],
    ['2028 年設定難度目標', true],
    ['今年年底挑戰 5.11b', false],
    ['今年 12 月 31 日', false],
    ['今年 12/31 前', false],
    ['今年挑戰 5.11b，期限 2028-12-31', false],
    ['今年挑戰 5.11b，期限明天', false],
    ['今年挑戰 5.11b，期限 12.31', false],
  ] as const)('日期精度依使用者原文 %s', async (query, omit) => {
    const ctx = makeCtx({
      userId: 'user-1',
      onDraft: vi.fn(),
      goalYearOnly: hasYearOnlyGoal(query),
    })
    const input = { ...create, target_date: '2028-12-31' }
    const result = await draftGoalChangeTool.execute(input, ctx)
    expect(draft.mock.calls.at(-1)?.[2]).toEqual(omit ? create : input)
    expect(draftGoalChangeTool.formatResult(result).content.includes('未設定日期')).toBe(omit)
    draft.mockReset()
  })
  it('operation_id 依變更內容產生，重送時呼叫順序改變仍對到同一張', async () => {
    const progress = { action: 'progress', goal_id: 'goal-9', current_value: '3' } as const
    const run = async (order: ReadonlyArray<typeof create | typeof progress>) => {
      const ctx = makeCtx({ userId: 'user-1', onDraft: vi.fn() })
      ctx.draftOperations = { prefix: 'req-abc12345', seen: {} }
      draft.mockResolvedValue({
        id: 'd',
        module: 'goals',
        operation_id: 'x',
        payload: create,
        approval_token: 'PRIVATE',
        expires_at: '2027-01-01T00:00:00.000Z',
      })
      const ids: Record<string, unknown> = {}
      for (const payload of order) {
        await draftGoalChangeTool.execute(payload, ctx)
        ids[payload.action] = draft.mock.calls.at(-1)?.[3]
      }
      return ids
    }
    const first = await run([create, progress])
    const retry = await run([progress, create])
    expect(retry).toEqual(first)
    expect(first.progress).toBe('req-abc12345:progress.goal-9:0')
    expect(first.create).toBe('req-abc12345:create:0')
    draft.mockReset()
  })
  it.each([
    create,
    { action: 'progress', goal_id: 'goal-1', current_value: '5.11a' } as const,
    { action: 'achieve', goal_id: 'goal-1' } as const,
  ])('只送出 $action 草稿，模型與追蹤看不到票證', async (payload) => {
    const onDraft = vi.fn()
    const ctx = makeCtx({ userId: 'user-1', onDraft })
    const card = {
      id: 'draft-1',
      module: 'goals' as const,
      operation_id: 'draft-1',
      payload,
      approval_token: 'PRIVATE',
      expires_at: '2027-01-01T00:00:00.000Z',
    }
    draft.mockResolvedValueOnce(card)
    const prepare = vi.spyOn(ctx.env.DB, 'prepare')
    const raw = await draftGoalChangeTool.execute(payload, ctx)
    expect(prepare).not.toHaveBeenCalled()
    expect(draft).toHaveBeenLastCalledWith(ctx.env.DB, 'user-1', payload, undefined)
    expect(onDraft).toHaveBeenCalledWith(card)
    expect(raw).toEqual({ drafted: true })
    const result = draftGoalChangeTool.formatResult(raw)
    expect(result.content).toContain('尚未變更')
    expect(JSON.stringify(result)).not.toContain('PRIVATE')
  })
  it.each([
    [create, null, vi.fn()],
    [create, 'user-1', undefined],
    [{ action: 'create' }, 'user-1', vi.fn()],
    [{ action: 'achieve' }, 'user-1', vi.fn()],
    [{ action: 'progress', goal_id: 'goal-1' }, 'user-1', vi.fn()],
    [{ ...create, user_id: 'other' }, 'user-1', vi.fn()],
  ] as const)('拒絕不完整、越權或無法交付的草稿 %j', async (payload, userId, onDraft) => {
    draft.mockClear()
    const result = await draftGoalChangeTool.execute(payload, makeCtx({ userId, onDraft }))
    expect(result).toHaveProperty('error')
    expect(draft).not.toHaveBeenCalled()
  })
  it('串流錯誤不可洩漏票證', async () => {
    draft.mockResolvedValueOnce({
      id: 'draft-1',
      payload: create,
      approval_token: 'PRIVATE',
      expires_at: '2027-01-01T00:00:00.000Z',
    })
    const result = await draftGoalChangeTool.execute(
      create,
      makeCtx({ userId: 'user-1', onDraft: vi.fn().mockRejectedValue(new Error('PRIVATE')) })
    )
    expect(result).toHaveProperty('error')
    expect(JSON.stringify(result)).not.toContain('PRIVATE')
  })
  it.each([
    [410, 'Gone', '草稿已過期'],
    [409, 'GoalChanged', '目標已變更'],
  ] as const)('重送遇到 %s 不發卡也不誤報成功', async (status, code, reason) => {
    const { GoalDraftError } = await import('../../domain/goal-drafts')
    const onDraft = vi.fn()
    draft.mockRejectedValueOnce(new GoalDraftError(status, code, 'PRIVATE'))
    const result = await draftGoalChangeTool.execute(create, makeCtx({ userId: 'user-1', onDraft }))
    expect(result).toMatchObject({ error: expect.stringContaining(reason) })
    expect(JSON.stringify(result)).not.toContain('PRIVATE')
    expect(onDraft).not.toHaveBeenCalled()
  })
  it('已處理過的操作回覆模型不要說失敗', async () => {
    const { GoalDraftError } = await import('../../domain/goal-drafts')
    draft.mockRejectedValueOnce(new GoalDraftError(409, 'Conflict', 'x'))
    const result = await draftGoalChangeTool.execute(
      create,
      makeCtx({ userId: 'user-1', onDraft: vi.fn() })
    )
    expect(String((result as { error: string }).error)).toContain('已經處理過')
  })
  it('日期等輸入錯誤把原因交給模型修正', async () => {
    const { GoalDraftError } = await import('../../domain/goal-drafts')
    draft.mockRejectedValueOnce(
      new GoalDraftError(400, 'Bad Request', '目標日期不可早於今天（2026-12-26）')
    )
    const result = await draftGoalChangeTool.execute(
      create,
      makeCtx({ userId: 'user-1', onDraft: vi.fn() })
    )
    expect(String((result as { error: string }).error)).toContain('目標日期不可早於今天')
  })
})
