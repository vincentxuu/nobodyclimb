import { describe, expect, it } from 'vitest'
import type { AIDocument } from '../../../types'
import { formatRouteForLLM, formatRouteLength, formatSqlRowForLLM } from '../documents'

// production routes.height 是文字且已帶單位（「7m」），hybrid context 又補一次「m」變成「7mm」；
// RAG 文件的索引文字是「路線長度：7m 公尺」

describe('formatRouteLength', () => {
  it.each([
    ['7m', '7m'],
    ['10m 公尺', '10m'],
    ['10 公尺', '10m'],
    ['12米', '12m'],
    ['15 m', '15m'],
    ['20 meters', '20m'],
    ['22', '22m'],
    ['8m/7m', '8m/7m'],
    ['', ''],
    ['  ', ''],
  ])('%j → %j', (input, expected) => {
    expect(formatRouteLength(input)).toBe(expected)
  })

  it('數字補單位，空值回空字串', () => {
    expect(formatRouteLength(18)).toBe('18m')
    expect(formatRouteLength(0)).toBe('')
    expect(formatRouteLength(null)).toBe('')
    expect(formatRouteLength(undefined)).toBe('')
  })
})

describe('路線摘要的長度只出現一次單位', () => {
  it('RAG 文件「路線長度：10m 公尺」→「路線長度：10m」', () => {
    const doc = {
      type: 'route',
      text: '路線名稱：幼龍\n難度等級：5.4\n路線長度：10m 公尺',
    } as unknown as AIDocument
    const text = formatRouteForLLM(doc)
    expect(text).toContain('路線長度：10m')
    expect(text).not.toMatch(/mm|公尺/)
  })

  it('SQL 列 height「7m」不會變成「7mm」', () => {
    const text = formatSqlRowForLLM({ name: '演奏台五', grade: '5.3', height: '7m' })
    expect(text).toContain('路線長度：7m')
    expect(text).not.toContain('7mm')
  })
})
