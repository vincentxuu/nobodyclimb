import { describe, expect, it } from 'vitest'
import { parseJudgeResponse } from '../llm'
import { extractResponseText } from '../types'

describe('extractResponseText', () => {
  it('回字串時去頭尾空白', () => {
    expect(extractResponseText({ response: '  hi \n' })).toBe('hi')
  })

  it('模型回物件時序列化成 JSON，judge 能解析', () => {
    const raw = extractResponseText({
      response: { groundedness: 0.8, quality: 3, constraint_ok: true },
    })
    expect(raw).not.toBe('[object Object]')
    expect(parseJudgeResponse(raw)).toEqual({ groundedness: 0.8, quality: 3, constraint_ok: true })
  })

  it('沒有 response 時回空字串', () => {
    expect(extractResponseText(undefined)).toBe('')
  })
})
