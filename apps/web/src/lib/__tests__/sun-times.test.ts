import { getSunTimes } from '@nobodyclimb/utils'

// CWA 每日天文現象（https://www.cwa.gov.tw/V8/C/K/astronomy_day.html）2026 年的官方值：
// 日出 sr、日沒 ss、民用暮光終 lCs
const CWA = {
  newTaipei: {
    '2026-03-20': ['05:58', '18:05', '18:28'],
    '2026-06-21': ['05:05', '18:46', '19:12'],
    '2026-09-23': ['05:43', '17:50', '18:12'],
    '2026-12-21': ['06:34', '17:09', '17:34'],
  },
  pingtung: {
    '2026-03-20': ['06:03', '18:09', '18:31'],
    '2026-06-21': ['05:14', '18:46', '19:11'],
    '2026-09-23': ['05:47', '17:54', '18:16'],
    '2026-12-21': ['06:34', '17:18', '17:43'],
  },
} as const

// 縣市政府所在地（CWA 縣市資料的代表點）
const NEW_TAIPEI_SEAT = [25.012, 121.4657] as const
const PINGTUNG_SEAT = [22.6827, 120.4884] as const
const LONGDONG = [25.1085, 121.9215] as const

/** Date → 台灣時間當天 0 點起算的分鐘數 */
function taipeiMinutes(date: Date | null): number {
  if (!date) throw new Error('expected a time')
  const [h, m] = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Taipei',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(date)
    .split(':')
    .map(Number)
  return h * 60 + m
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

function expectWithin(
  coords: readonly [number, number],
  expected: Record<string, readonly [string, string, string]>,
  tolerance: number
) {
  for (const [date, [sunrise, sunset, dusk]] of Object.entries(expected)) {
    const times = getSunTimes(date, coords[0], coords[1])
    expect(Math.abs(taipeiMinutes(times.sunrise) - toMinutes(sunrise))).toBeLessThanOrEqual(
      tolerance
    )
    expect(Math.abs(taipeiMinutes(times.sunset) - toMinutes(sunset))).toBeLessThanOrEqual(tolerance)
    expect(Math.abs(taipeiMinutes(times.civilDusk) - toMinutes(dusk))).toBeLessThanOrEqual(
      tolerance
    )
  }
}

describe('日出日落計算與 CWA 官方值比對', () => {
  it('新北市政府所在地：四季誤差 2 分鐘內', () => {
    expectWithin(NEW_TAIPEI_SEAT, CWA.newTaipei, 2)
  })

  it('屏東縣政府所在地：四季誤差 2 分鐘內', () => {
    expectWithin(PINGTUNG_SEAT, CWA.pingtung, 2)
  })

  it('龍洞岩場與新北市官方值相差 3 分鐘內', () => {
    expectWithin(LONGDONG, CWA.newTaipei, 3)
  })
})

describe('getSunTimes', () => {
  it('天黑（民用暮光結束）在日落之後', () => {
    const t = getSunTimes('2026-12-10', LONGDONG[0], LONGDONG[1])
    expect(t.sunrise!.getTime()).toBeLessThan(t.sunset!.getTime())
    expect(t.sunset!.getTime()).toBeLessThan(t.civilDusk!.getTime())
  })

  it('結果與執行環境的時區無關（以台灣日期計算）', () => {
    const t = getSunTimes('2026-12-21', NEW_TAIPEI_SEAT[0], NEW_TAIPEI_SEAT[1])
    expect(t.sunset!.toISOString().slice(0, 10)).toBe('2026-12-21')
  })
})
