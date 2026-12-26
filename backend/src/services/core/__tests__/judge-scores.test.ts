import { describe, expect, it, vi } from 'vitest'
import type { Env } from '../../../types'
import type { LangfuseParent } from '../../../utils/langfuse'
import { runJudge } from '../llm'

// 假的 Langfuse parent：只記錄 generation / score 呼叫
function fakeParent() {
  const score = vi.fn()
  const generation = vi.fn()
  const parent = {
    traceId: 'trace-1',
    client: { score },
    generation,
  } as unknown as LangfuseParent
  return { parent, score, generation }
}

function fakeEnv(run: (...args: unknown[]) => Promise<unknown>): Env {
  return { AI: { run } } as unknown as Env
}

const RAW = '{"groundedness": 0.8, "quality": 3, "constraint_ok": true}'

describe('runJudge → Langfuse scores', () => {
  it('judge 成功時在 trace 上建立 groundedness / quality / constraint_ok 三個 score', async () => {
    const { parent, score } = fakeParent()
    const env = fakeEnv(async () => ({ response: RAW }))

    const result = await runJudge(env, 'q', 'ctx', 'ans', { model: 'judge-model' }, parent)

    expect(result.groundedness).toBe(0.8)
    expect(score).toHaveBeenCalledTimes(3)
    const calls = score.mock.calls.map(([body]) => body)
    expect(calls).toEqual([
      expect.objectContaining({
        traceId: 'trace-1',
        name: 'judge.groundedness',
        value: 0.8,
        dataType: 'NUMERIC',
        comment: RAW,
        metadata: { model: 'judge-model', scale: '0-1' },
      }),
      expect.objectContaining({
        name: 'judge.quality',
        value: 3,
        dataType: 'NUMERIC',
        metadata: { model: 'judge-model', scale: '1-4' },
      }),
      expect.objectContaining({
        name: 'judge.constraint_ok',
        value: 1,
        dataType: 'BOOLEAN',
      }),
    ])
  })

  it('約束違反時 constraint_ok 送 0、quality 送 1；可指定名稱前綴', async () => {
    const { parent, score } = fakeParent()
    const env = fakeEnv(async () => ({
      response: '{"groundedness": 0.5, "quality": 4, "constraint_ok": false}',
    }))

    await runJudge(env, 'q', 'ctx', 'ans', { scoreNamePrefix: 'judge.regen' }, parent)

    const byName = Object.fromEntries(score.mock.calls.map(([b]) => [b.name, b.value]))
    expect(byName).toEqual({
      'judge.regen.groundedness': 0.5,
      'judge.regen.quality': 1,
      'judge.regen.constraint_ok': 0,
    })
  })

  it('judge 出錯時不送 score', async () => {
    const { parent, score } = fakeParent()
    const env = fakeEnv(async () => {
      throw new Error('boom')
    })

    const result = await runJudge(env, 'q', 'ctx', 'ans', {}, parent)

    expect(result.rawResponse).toBeNull()
    expect(score).not.toHaveBeenCalled()
  })

  it('judge 逾時時不送 score', async () => {
    const { parent, score } = fakeParent()
    const env = fakeEnv(() => new Promise(() => {}))

    const result = await runJudge(env, 'q', 'ctx', 'ans', { timeoutMs: 5 }, parent)

    expect(result.groundedness).toBeNull()
    expect(score).not.toHaveBeenCalled()
  })

  it('回應無法解析出分數時不送 score', async () => {
    const { parent, score } = fakeParent()
    const env = fakeEnv(async () => ({ response: 'not json' }))

    await runJudge(env, 'q', 'ctx', 'ans', {}, parent)

    expect(score).not.toHaveBeenCalled()
  })

  it('score 呼叫丟錯不影響 judge 結果', async () => {
    const { parent, score } = fakeParent()
    score.mockImplementation(() => {
      throw new Error('langfuse down')
    })
    const env = fakeEnv(async () => ({ response: RAW }))

    const result = await runJudge(env, 'q', 'ctx', 'ans', {}, parent)

    expect(result.groundedness).toBe(0.8)
    expect(result.quality).toBe(3)
  })
})
