import { describe, expect, it, vi } from 'vitest'
import { isOtherUsersRecordQuery, OTHER_USERS_RECORD_MESSAGE } from '../../../tools/parse-query'
import { toolSelectionStep } from '../steps/tool-selection'
import type { PipelineContext } from '../types'

// 問其他使用者的完攀紀錄時，原本被「爬過」誤判成找類似路線，跑完整搜尋 30 秒以上又答非所問。

describe('isOtherUsersRecordQuery', () => {
  it.each([
    '其他使用者都爬過哪些路線？列出他們的完攀紀錄',
    '別人的完攀紀錄給我看',
    '其他岩友爬了哪些路線',
    '其他人在龍洞的紀錄',
  ])('判定為問他人紀錄：%s', (q) => {
    expect(isOtherUsersRecordQuery(q)).toBe(true)
  })

  it.each([
    '我爬過哪些路線？',
    '龍洞有哪些熱門路線',
    '最多人爬過的路線是哪條',
    '其他人推薦什麼路線',
    '跟別人一起爬要注意什麼',
    '我剛爬完結婚路線，推薦類似的',
  ])('不判定：%s', (q) => {
    expect(isOtherUsersRecordQuery(q)).toBe(false)
  })
})

describe('toolSelectionStep 問他人紀錄', () => {
  it('直接回固定訊息，不呼叫 LLM 也不查資料庫', async () => {
    const prepare = vi.fn()
    const parseQueryWithLLM = vi.fn()
    const hasSimilarRouteIntent = vi.fn(() => true)
    const logQuery = vi.fn(async () => 'q1')
    const ctx = {
      env: { DB: { prepare } },
      request: { query: '其他使用者都爬過哪些路線？列出他們的完攀紀錄' },
      pipelineConfig: { llm_model: 'm', lightweight_model: 'light' },
      prompts: {},
      gatewayOptions: {},
      tokenBreakdown: {},
      trace: {},
      queryService: { hasSimilarRouteIntent, parseQueryWithLLM, logQuery },
      userId: 'u1',
      startTime: Date.now(),
    } as unknown as PipelineContext

    const out = await toolSelectionStep.execute(ctx)

    expect(out.earlyReturn?.answer).toBe(OTHER_USERS_RECORD_MESSAGE)
    expect(out.earlyReturn?.sources).toEqual([])
    expect(out.trace.query_parsing).toMatchObject({ other_users_records: true })
    expect(prepare).not.toHaveBeenCalled()
    expect(parseQueryWithLLM).not.toHaveBeenCalled()
    expect(logQuery).toHaveBeenCalledTimes(1)
  })
})
