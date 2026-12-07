import { describe, expect, it } from 'vitest'
import { unwrapAskResponse } from '../lib/ask-response'

describe('unwrapAskResponse', () => {
  it('取出 { success, data } 的內層', () => {
    expect(unwrapAskResponse({ success: true, data: { answer: 'a', query_id: 'q' } })).toEqual({
      answer: 'a',
      query_id: 'q',
    })
  })
  it('舊格式直接回欄位', () => {
    expect(unwrapAskResponse({ answer: 'a' })).toEqual({ answer: 'a' })
  })
  it('非物件回空物件', () => {
    expect(unwrapAskResponse(null)).toEqual({})
  })
})
