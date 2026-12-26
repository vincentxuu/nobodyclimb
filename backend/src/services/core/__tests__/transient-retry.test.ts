import { describe, expect, it, vi } from 'vitest'
import { TimeoutError } from '../../../utils/timeout'
import { isTransientAIError, withTransientRetry } from '../transient-retry'

// 2026-12-10 production smoke：hybrid 生成遇到 Workers AI「3040: Capacity temporarily exceeded」，
// 使用者只拿到「AI 服務暫時發生問題」

const capacityError = () =>
  new Error('AiError: 3040: Capacity temporarily exceeded, please try again.')

describe('isTransientAIError', () => {
  it.each([
    ['AiError: 3040: Capacity temporarily exceeded, please try again.'],
    ['503 Service Unavailable'],
    ['upstream returned 502'],
    ['Internal server error'],
  ])('%s → 暫時性', (message) => {
    expect(isTransientAIError(new Error(message))).toBe(true)
  })

  it.each([
    ['429 Too Many Requests'],
    ['3036: account daily limit reached'],
    ['400 Bad Request'],
    ['boom'],
  ])('%s → 不是暫時性', (message) => {
    expect(isTransientAIError(new Error(message))).toBe(false)
  })

  it('我們自己的逾時不算（時間已用完，交給逾時降級）', () => {
    expect(isTransientAIError(new TimeoutError('llm-generation', 18000))).toBe(false)
  })

  it('帶 5xx status 的物件算暫時性', () => {
    expect(isTransientAIError({ status: 503 })).toBe(true)
    expect(isTransientAIError({ status: 404 })).toBe(false)
  })
})

describe('withTransientRetry', () => {
  it('暫時性錯誤重試一次後成功', async () => {
    const fn = vi.fn().mockRejectedValueOnce(capacityError()).mockResolvedValueOnce('ok')
    const onRetry = vi.fn()
    await expect(withTransientRetry(fn, { backoffMs: 0, onRetry })).resolves.toBe('ok')
    expect(fn).toHaveBeenCalledTimes(2)
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('只重試一次：第二次仍失敗就往外丟', async () => {
    const fn = vi.fn().mockRejectedValue(capacityError())
    await expect(withTransientRetry(fn, { backoffMs: 0 })).rejects.toThrow('3040')
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('非暫時性錯誤不重試', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('400 Bad Request'))
    await expect(withTransientRetry(fn, { backoffMs: 0 })).rejects.toThrow('400')
    expect(fn).toHaveBeenCalledOnce()
  })

  it('剩餘時間不足 minRemainingMs 就不重試', async () => {
    const fn = vi.fn().mockRejectedValue(capacityError())
    await expect(
      withTransientRetry(fn, {
        backoffMs: 0,
        deadlineAt: Date.now() + 3000,
        minRemainingMs: 6000,
      })
    ).rejects.toThrow('3040')
    expect(fn).toHaveBeenCalledOnce()
  })

  it('shouldRetry 回 false（例如串流已送出 token）就不重試', async () => {
    const fn = vi.fn().mockRejectedValue(capacityError())
    await expect(
      withTransientRetry(fn, { backoffMs: 0, shouldRetry: () => false })
    ).rejects.toThrow('3040')
    expect(fn).toHaveBeenCalledOnce()
  })
})
