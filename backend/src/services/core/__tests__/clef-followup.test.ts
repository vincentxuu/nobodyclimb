import { describe, expect, it, vi } from 'vitest'
import type { AIChatMessage } from '../../../types'
import {
  buildFollowupQuestions,
  buildFollowupState,
  CLEF_FOLLOWUP_THRESHOLD,
  detectFollowUp,
  parseFollowupModel,
} from '../clef-followup'
import { isFollowUpQuery } from '../conversation-context'

const history: AIChatMessage[] = [
  { role: 'user', content: '龍洞有哪些適合新手的路線？' },
  { role: 'assistant', content: '推薦：新手上路 5.7、小白兔 5.8、黃金谷之歌 5.9。' },
]

function envWith(run: (...args: unknown[]) => Promise<unknown>) {
  const fn = vi.fn(run)
  return { env: { AI: { run: fn } } as never, run: fn }
}

describe('parseFollowupModel', () => {
  it.each([
    [undefined, 'regex'],
    ['', 'regex'],
    ['regex', 'regex'],
    ['llama', 'regex'],
    ['clef', 'clef'],
    ['clef-flash', 'clef-flash'],
  ])('%s → %s', (v, want) => {
    expect(parseFollowupModel(v)).toBe(want)
  })
})

describe('detectFollowUp', () => {
  it('regex（預設）：不呼叫 Clef，結果與 isFollowUpQuery 相同', async () => {
    const { env, run } = envWith(async () => ({}))
    for (const q of ['這些路線中哪一條最短？', '那大砲岩呢？', '龍洞在哪裡？', '推薦台中的岩場']) {
      const d = await detectFollowUp({ env, model: 'regex', query: q, recentHistory: history })
      expect(d.isFollowUp).toBe(isFollowUpQuery(q, history))
      expect(d.detector).toBe('regex')
      expect(d.configured).toBe('regex')
      expect(d.clef_prob).toBeUndefined()
    }
    expect(run).not.toHaveBeenCalled()
  })

  it('沒有對話歷史：不是追問、不呼叫 Clef', async () => {
    const { env, run } = envWith(async () => ({}))
    const d = await detectFollowUp({ env, model: 'clef', query: '這些哪條最短', recentHistory: [] })
    expect(d.isFollowUp).toBe(false)
    expect(run).not.toHaveBeenCalled()
  })

  it('Clef 機率 ≥ 0.5 判為追問（regex 沒命中也一樣），並帶模型名與題目', async () => {
    const { env, run } = envWith(async () => ({ answers: { needs_context: { noul: 0.91234 } } }))
    const d = await detectFollowUp({
      env,
      model: 'clef',
      query: '要帶幾條快扣？',
      recentHistory: history,
    })
    expect(d).toMatchObject({ isFollowUp: true, detector: 'clef', regex: false, clef_prob: 0.9123 })
    expect(run).toHaveBeenCalledWith('@cf/cloudflare/clef', {
      state: buildFollowupState('要帶幾條快扣？', history),
      questions: buildFollowupQuestions(),
    })
  })

  it('Clef 機率 < 0.5 判為非追問（即使 regex 命中）', async () => {
    const { env } = envWith(async () => ({ answers: { needs_context: { noul: 0.1 } } }))
    const d = await detectFollowUp({
      env,
      model: 'clef-flash',
      query: '其中哪一條最短？',
      recentHistory: history,
    })
    expect(d).toMatchObject({ isFollowUp: false, detector: 'clef-flash', regex: true })
    expect(CLEF_FOLLOWUP_THRESHOLD).toBe(0.5)
  })

  it('逾時退回 regex，fallback_reason=timeout', async () => {
    const { env } = envWith(() => new Promise((r) => setTimeout(() => r({}), 200)))
    const d = await detectFollowUp({
      env,
      model: 'clef',
      query: '其中哪一條最短？',
      recentHistory: history,
      timeoutMs: 20,
    })
    expect(d).toMatchObject({
      isFollowUp: true,
      detector: 'regex',
      configured: 'clef',
      fallback_reason: 'timeout',
    })
  })

  it('錯誤退回 regex，fallback_reason=error', async () => {
    const { env } = envWith(async () => {
      throw new Error('boom')
    })
    const d = await detectFollowUp({
      env,
      model: 'clef',
      query: '龍洞在哪裡？',
      recentHistory: history,
    })
    expect(d).toMatchObject({ isFollowUp: false, detector: 'regex', fallback_reason: 'error' })
  })

  it('回應沒有 noul 退回 regex，fallback_reason=invalid', async () => {
    const { env } = envWith(async () => ({ answers: { needs_context: { choice: 'x' } } }))
    const d = await detectFollowUp({
      env,
      model: 'clef',
      query: '其中哪一條最短？',
      recentHistory: history,
    })
    expect(d).toMatchObject({ isFollowUp: true, detector: 'regex', fallback_reason: 'invalid' })
  })
})

describe('buildFollowupState / questions（與離線評測一字不差）', () => {
  it('state 格式', () => {
    expect(buildFollowupState('第二條在哪？', history)).toBe(
      '攀岩問答系統的多輪對話。\n對話歷史：\n使用者：龍洞有哪些適合新手的路線？\n助理：推薦：新手上路 5.7、小白兔 5.8、黃金谷之歌 5.9。\n\n使用者最新一句：第二條在哪？'
    )
  })
  it('只帶最近 4 則，assistant 截斷', () => {
    const long: AIChatMessage[] = [
      { role: 'user', content: 'a1' },
      { role: 'assistant', content: 'b1' },
      { role: 'user', content: 'a2' },
      { role: 'assistant', content: 'x'.repeat(50) },
      { role: 'user', content: 'a3' },
      { role: 'assistant', content: 'y'.repeat(50) },
    ]
    const s = buildFollowupState('q', long, 10)
    expect(s).not.toContain('a1')
    expect(s).toContain(`助理：${'y'.repeat(10)}\n`)
  })
  it('題目文字', () => {
    expect(buildFollowupQuestions()).toEqual({
      needs_context: {
        type: 'noul',
        instructions:
          '使用者最新一句是否依賴前文才能理解（指代上一輪的路線/岩場、省略主詞或地點、「那 X 呢」「還有嗎」），需要改寫成獨立問題才能檢索？若這句話本身就是完整、獨立的新問題，回答否。',
      },
    })
  })
})
