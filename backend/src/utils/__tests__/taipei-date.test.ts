import { describe, expect, it } from 'vitest'
import { buildTodayDirective, taipeiToday } from '../taipei-date'

describe('taipei-date', () => {
  it('以台灣時區換日', () => {
    expect(taipeiToday(new Date('2026-12-25T16:30:00Z'))).toBe('2026-12-26')
    expect(taipeiToday(new Date('2026-12-25T15:30:00Z'))).toBe('2026-12-25')
  })

  it('指示包含今天日期與星期', () => {
    expect(buildTodayDirective(new Date('2026-12-26T04:00:00Z'))).toContain(
      '今天是 2026-12-26（星期六'
    )
  })
})
