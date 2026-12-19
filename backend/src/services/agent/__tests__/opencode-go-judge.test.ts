import { describe, expect, it, vi } from 'vitest'
import type { Env } from '../../../types'
import { runAsyncJudge } from '../guards'
import { runOpenCodeGoJudge } from '../opencode-go-judge'
import type { ModelMap } from '../types'

const env = { OPENCODE_GO_API_KEY: 'test' } as Env

describe('OpenCode Go judge', () => {
  it('uses System One endpoint and maps typed answers to existing judge scores', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          answers: {
            groundedness: { score: 3 },
            quality: { score: 2.2 },
            constraints: { noul: 0.9 },
          },
        })
      )
    )
    try {
      expect(
        await runAsyncJudge(env, 'question', 'context', 'answer', {
          judge: { provider: 'opencode-go', model: 'jev-1.14' },
        } as ModelMap)
      ).toEqual({ groundedness: 0.75, quality: 3 })
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://opencode.ai/inference/go/systemone/v1/systemone',
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: 'Bearer test' }),
          body: expect.stringContaining('"type":"score"'),
        })
      )
    } finally {
      fetchSpy.mockRestore()
    }
  })
  it('leaves groundedness unknown without source context', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          answers: {
            groundedness: { score: 0 },
            quality: { score: 2 },
            constraints: { noul: 1 },
          },
        })
      )
    )
    try {
      expect(await runOpenCodeGoJudge(env, 'q', '', 'a', 'jev-1.14', null)).toEqual({
        groundedness: null,
        quality: 3,
      })
    } finally {
      fetchSpy.mockRestore()
    }
  })
  it('rejects missing keys and malformed answers', async () => {
    await expect(runOpenCodeGoJudge({} as Env, 'q', 'c', 'a', 'jev-1.14', null)).rejects.toThrow(
      'OPENCODE_GO_API_KEY'
    )
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ answers: {} })))
    try {
      await expect(runOpenCodeGoJudge(env, 'q', 'c', 'a', 'jev-1.14', null)).rejects.toThrow(
        'invalid answers'
      )
    } finally {
      fetchSpy.mockRestore()
    }
  })
})
