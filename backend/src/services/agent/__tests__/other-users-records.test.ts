import { describe, expect, it } from 'vitest'
import { OTHER_USERS_RECORD_MESSAGE } from '../../tools/parse-query'
import type { RunAgentParams } from '../index'
import { runAgent } from '../index'

// agent 模式問其他使用者的完攀紀錄時，模型有時當成問自己的紀錄，回「我目前沒有任何完攀記錄」。

describe('runAgent 問他人紀錄', () => {
  it('不進 agent loop，直接回固定訊息', async () => {
    const result = await runAgent({
      query: '其他使用者都爬過哪些路線？列出他們的完攀紀錄',
      userId: 'u1',
      env: {} as RunAgentParams['env'],
    })
    expect(result.answer).toBe(OTHER_USERS_RECORD_MESSAGE)
    expect(result.toolCallCount).toBe(0)
    expect(result.totalTokens).toBe(0)
  })
})
