import { getSunTimes } from '@nobodyclimb/utils'
import { formatTaipeiDate, formatTaipeiTime } from '../taipei-time'

describe('台灣時間格式化', () => {
  it('Date 轉成台灣時間 HH:mm，與手機時區無關', () => {
    expect(formatTaipeiTime(new Date('2026-12-10T09:04:00Z'))).toBe('17:04')
    expect(formatTaipeiTime(new Date('2026-12-09T22:27:00Z'))).toBe('06:27')
    expect(formatTaipeiTime(null)).toBe('--:--')
  })

  it('台灣日期轉成「月/日（週X）」', () => {
    expect(formatTaipeiDate('2026-12-10')).toBe('12/10（週四）')
    expect(formatTaipeiDate('2026-12-13')).toBe('12/13（週日）')
  })

  it('搭配共用的日出日落計算：龍洞 2026-12-21 日落約 17:0x', () => {
    const { sunset } = getSunTimes('2026-12-21', 25.1085, 121.9215)
    expect(formatTaipeiTime(sunset)).toMatch(/^17:0\d$/)
  })
})
