import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Env } from '../../../types'
import { rewriteFollowUpQuery } from '../conversation-context'
import { parseQueryWithLLM } from '../llm'
import {
  callWithModelFallback,
  DEFAULT_FALLBACK_MODEL,
  ModelFallbackError,
  modelCallMetaOf,
  normalizeFallbackModel,
  resolveFallbackModel,
} from '../model-fallback'
import { isTransientAIError } from '../transient-retry'

// production 主模型 deepseek-v4.1-flash 常遇到 Workers AI「3040: Capacity temporarily exceeded」
// （每個模型的全域容量上限），同一模型重試一次仍常失敗：改用備援模型（上一個 production 模型）。

const PRIMARY = '@cf/deepseek-ai/deepseek-v4.1-flash-1017'
const FALLBACK = '@cf/meta/llama-4-scout-17b-16e-instruct'
const GATEWAY = { gateway: { id: 'nobodyclimb' } }

const capacityError = () =>
  new Error('AiError: 3040: Capacity temporarily exceeded, please try again.')

/** 模擬 env.AI.run：依模型決定成功或失敗，記錄每次 (model, inputs, options) */
function fakeRun(behaviour: Record<string, Array<'3040' | 'ok' | 'bad'>>) {
  const counters: Record<string, number> = {}
  return vi.fn(async (model: string, _inputs: unknown, _options?: unknown) => {
    const i = counters[model] ?? 0
    counters[model] = i + 1
    const step = behaviour[model]?.[i] ?? 'ok'
    if (step === '3040') throw capacityError()
    if (step === 'bad') throw new Error('AiError: 5006: Invalid input')
    return { response: `answer from ${model}` }
  })
}

function callVia(run: ReturnType<typeof fakeRun>) {
  return (model: string, runOptions: Record<string, unknown> | undefined) =>
    run(model, { messages: [{ role: 'user', content: 'q' }] }, runOptions)
}

afterEach(() => {
  vi.useRealTimers()
})

describe('normalizeFallbackModel / resolveFallbackModel', () => {
  it('未設定時用預設的 llama-4-scout', () => {
    expect(DEFAULT_FALLBACK_MODEL).toBe(FALLBACK)
    expect(normalizeFallbackModel(undefined)).toBe(FALLBACK)
    expect(resolveFallbackModel(undefined, PRIMARY)).toBe(FALLBACK)
  })

  it.each([[''], ['  '], ['none'], ['NONE']])('%j 表示關閉', (raw) => {
    expect(normalizeFallbackModel(raw)).toBe('')
    expect(resolveFallbackModel(raw, PRIMARY)).toBeNull()
  })

  it('與主模型相同時不切', () => {
    expect(resolveFallbackModel(FALLBACK, FALLBACK)).toBeNull()
  })
})

describe('callWithModelFallback', () => {
  it('rejectIfBusy 放在 env.AI.run 的第三個參數，並與既有 gateway 參數合併，不放進 inputs', async () => {
    const run = fakeRun({})
    const out = await callWithModelFallback(callVia(run), {
      primaryModel: PRIMARY,
      fallbackModel: FALLBACK,
      runOptions: GATEWAY,
    })
    expect(run).toHaveBeenCalledOnce()
    const [, inputs, options] = run.mock.calls[0]
    expect(options).toEqual({ gateway: { id: 'nobodyclimb' }, rejectIfBusy: true })
    expect(inputs).not.toHaveProperty('rejectIfBusy')
    expect(out.meta).toEqual({ model_used: PRIMARY, fallback_used: false, retried: false })
  })

  it('沒有 gateway 時第三個參數只有 rejectIfBusy', async () => {
    const run = fakeRun({})
    await callWithModelFallback(callVia(run), { primaryModel: PRIMARY, runOptions: undefined })
    expect(run.mock.calls[0][2]).toEqual({ rejectIfBusy: true })
  })

  it('3040 → 0.5 秒後重試仍 3040 → 備援模型成功（備援一般排隊，不帶 rejectIfBusy）', async () => {
    vi.useFakeTimers()
    const run = fakeRun({ [PRIMARY]: ['3040', '3040'] })
    const onFallback = vi.fn()
    const pending = callWithModelFallback(callVia(run), {
      primaryModel: PRIMARY,
      fallbackModel: FALLBACK,
      runOptions: GATEWAY,
      deadlineAt: Date.now() + 18000,
      onFallback,
    })
    await vi.runAllTimersAsync()
    const out = await pending
    expect(run.mock.calls.map((c) => c[0])).toEqual([PRIMARY, PRIMARY, FALLBACK])
    expect(run.mock.calls[0][2]).toMatchObject({ rejectIfBusy: true })
    expect(run.mock.calls[1][2]).toMatchObject({ rejectIfBusy: true })
    expect(run.mock.calls[2][2]).toEqual(GATEWAY)
    expect(out.result).toEqual({ response: `answer from ${FALLBACK}` })
    expect(out.meta).toEqual({
      model_used: FALLBACK,
      fallback_used: true,
      retried: true,
      primary_error: '3040',
    })
    expect(onFallback).toHaveBeenCalledWith(expect.any(Error), FALLBACK)
  })

  it('同一模型重試成功就不切備援', async () => {
    vi.useFakeTimers()
    const run = fakeRun({ [PRIMARY]: ['3040', 'ok'] })
    const pending = callWithModelFallback(callVia(run), {
      primaryModel: PRIMARY,
      fallbackModel: FALLBACK,
    })
    await vi.runAllTimersAsync()
    const out = await pending
    expect(run).toHaveBeenCalledTimes(2)
    expect(out.meta).toEqual({ model_used: PRIMARY, fallback_used: false, retried: true })
  })

  it.each([[''], ['none']])('備援關閉（%j）時丟出主模型的錯誤', async (fallbackModel) => {
    vi.useFakeTimers()
    const run = fakeRun({ [PRIMARY]: ['3040', '3040'] })
    const pending = callWithModelFallback(callVia(run), { primaryModel: PRIMARY, fallbackModel })
    const assertion = expect(pending).rejects.toThrow('3040')
    await vi.runAllTimersAsync()
    await assertion
    expect(run).toHaveBeenCalledTimes(2)
    const err = await pending.catch((e) => e)
    expect(modelCallMetaOf(err)).toMatchObject({
      fallback_skipped: 'disabled',
      fallback_used: false,
    })
  })

  it('備援與主模型相同時不重複呼叫', async () => {
    vi.useFakeTimers()
    const run = fakeRun({ [FALLBACK]: ['3040', '3040'] })
    const pending = callWithModelFallback(callVia(run), {
      primaryModel: FALLBACK,
      fallbackModel: FALLBACK,
    }).catch((e) => e)
    await vi.runAllTimersAsync()
    const err = await pending
    expect(run).toHaveBeenCalledTimes(2)
    expect(modelCallMetaOf(err)).toMatchObject({ fallback_skipped: 'same_as_primary' })
  })

  it('備援也失敗：丟出仍是暫時性錯誤（沿用既有降級），meta 記下兩邊的錯誤', async () => {
    vi.useFakeTimers()
    const run = fakeRun({ [PRIMARY]: ['3040', '3040'], [FALLBACK]: ['bad'] })
    const pending = callWithModelFallback(callVia(run), {
      primaryModel: PRIMARY,
      fallbackModel: FALLBACK,
    }).catch((e) => e)
    await vi.runAllTimersAsync()
    const err = await pending
    expect(err).toBeInstanceOf(ModelFallbackError)
    expect(isTransientAIError(err)).toBe(true)
    expect(String(err.message)).toContain('3040')
    expect(run).toHaveBeenCalledTimes(3)
    expect(modelCallMetaOf(err)).toMatchObject({
      fallback_used: true,
      primary_error: '3040',
      fallback_error: '5006',
    })
  })

  it('非暫時性錯誤不重試、不切備援，原樣丟出', async () => {
    const run = fakeRun({ [PRIMARY]: ['bad'] })
    const err = await callWithModelFallback(callVia(run), {
      primaryModel: PRIMARY,
      fallbackModel: FALLBACK,
    }).catch((e) => e)
    expect(run).toHaveBeenCalledOnce()
    expect(err).not.toBeInstanceOf(ModelFallbackError)
    expect(err.message).toContain('5006')
  })

  it('時間預算不夠時不切備援', async () => {
    vi.useFakeTimers()
    const run = fakeRun({ [PRIMARY]: ['3040', '3040'] })
    const pending = callWithModelFallback(callVia(run), {
      primaryModel: PRIMARY,
      fallbackModel: FALLBACK,
      // 夠重試（> 0.5s + 1s），不夠切備援（< 6s）
      deadlineAt: Date.now() + 3000,
      minRemainingMs: 1000,
    }).catch((e) => e)
    await vi.runAllTimersAsync()
    const err = await pending
    expect(run.mock.calls.map((c) => c[0])).toEqual([PRIMARY, PRIMARY])
    expect(modelCallMetaOf(err)).toMatchObject({ fallback_skipped: 'budget', retried: true })
  })

  it('shouldRetry 為 false（例如串流已送出 token）時不重試也不切備援', async () => {
    const run = fakeRun({ [PRIMARY]: ['3040'] })
    const err = await callWithModelFallback(callVia(run), {
      primaryModel: PRIMARY,
      fallbackModel: FALLBACK,
      shouldRetry: () => false,
    }).catch((e) => e)
    expect(run).toHaveBeenCalledOnce()
    expect(modelCallMetaOf(err)).toMatchObject({ fallback_skipped: 'not_retryable' })
  })
})

describe('LLM router 與追問改寫套用備援', () => {
  it('tool selection：主模型 3040 兩次 → 備援模型選工具，thinking 參數依備援模型家族', async () => {
    vi.useFakeTimers()
    const run = vi.fn(async (model: string, _inputs: Record<string, unknown>, _o?: unknown) => {
      if (model === PRIMARY) throw capacityError()
      return { response: '{"tool":"general_knowledge"}' }
    })
    const pending = parseQueryWithLLM(
      { AI: { run } } as unknown as Env,
      'q',
      PRIMARY,
      [],
      [],
      [],
      undefined,
      undefined,
      null,
      FALLBACK
    )
    await vi.runAllTimersAsync()
    const out = await pending
    expect(run.mock.calls.map((c) => c[0])).toEqual([PRIMARY, PRIMARY, FALLBACK])
    expect(run.mock.calls[0][1]).toHaveProperty('chat_template_kwargs')
    expect(run.mock.calls[0][2]).toEqual({ rejectIfBusy: true })
    expect(run.mock.calls[2][1]).not.toHaveProperty('chat_template_kwargs')
    expect(out.result?.tool).toBe('general_knowledge')
    expect(out.modelMeta).toMatchObject({ model_used: FALLBACK, fallback_used: true })
  })

  it('追問改寫：主模型 3040 兩次 → 備援模型改寫', async () => {
    vi.useFakeTimers()
    const run = vi.fn(async (model: string, _inputs: unknown, _o?: unknown) => {
      if (model === PRIMARY) throw capacityError()
      return { response: '龍洞適合新手的路線中哪一條最短？' }
    })
    const pending = rewriteFollowUpQuery({
      env: { AI: { run } } as unknown as Env,
      query: '這些路線中哪一條最短？',
      recentHistory: [
        { role: 'user', content: '龍洞新手路線推薦' },
        { role: 'assistant', content: '可以試試熱身路線。' },
      ],
      previousSources: [],
      model: PRIMARY,
      fallbackModel: FALLBACK,
    })
    await vi.runAllTimersAsync()
    const result = await pending
    expect(run.mock.calls.map((c) => c[0])).toEqual([PRIMARY, PRIMARY, FALLBACK])
    expect(result?.rewritten).toBe('龍洞適合新手的路線中哪一條最短？')
    expect(result?.modelMeta).toMatchObject({ model_used: FALLBACK, fallback_used: true })
  })
})
