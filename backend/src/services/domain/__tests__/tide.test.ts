import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Env } from '../../../types'
import { distanceMeters, getTideForecast, parseTideResponse, taipeiToday } from '../tide'

// F-A0021-001 回應結構（records.TideForecasts[].Location.TimePeriods.Daily[]）
function cwaResponse(daily: unknown[]) {
  return {
    success: 'true',
    records: {
      TideForecasts: [
        {
          Location: {
            LocationId: 'N00400',
            LocationName: '潛點龍洞南口水域 C 區',
            Latitude: '25.102',
            Longitude: '121.921',
            TimePeriods: { Daily: daily },
          },
        },
      ],
    },
  }
}

const day = (date: string, range: string, times: Array<[string, string, string | number]>) => ({
  Date: date,
  LunarDate: '十一月初一',
  TideRange: range,
  Time: times.map(([time, tide, height]) => ({
    DateTime: `${date}T${time}:00+08:00`,
    Tide: tide,
    TideHeights: { AboveTWVD: 0, AboveLocalMSL: height, AboveChartDatum: 0 },
  })),
})

const SAMPLE = cwaResponse([
  day('2026-12-09', '中', [['03:10', '乾潮', -40]]),
  day('2026-12-10', '大', [
    ['16:05', '滿潮', '52'],
    ['04:12', '乾潮', '-61'],
  ]),
  day('2026-12-11', '大', [['05:01', '乾潮', -58]]),
  day('2026-12-12', '中', [['05:50', '乾潮', -50]]),
  day('2026-12-13', '小', [['06:40', '乾潮', -30]]),
])

describe('parseTideResponse', () => {
  it('從指定日期起取 3 天，並依時間排序乾滿潮', () => {
    const result = parseTideResponse(SAMPLE, '2026-12-10')
    expect(result?.locationId).toBe('N00400')
    expect(result?.latitude).toBe(25.102)
    expect(result?.days.map((d) => d.date)).toEqual(['2026-12-10', '2026-12-11', '2026-12-12'])
    expect(result?.days[0]).toEqual({
      date: '2026-12-10',
      tideRange: 'large',
      events: [
        { time: '2026-12-10T04:12:00+08:00', type: 'low', heightCm: -61 },
        { time: '2026-12-10T16:05:00+08:00', type: 'high', heightCm: 52 },
      ],
    })
  })

  it('一天只有一次乾滿潮也正常解析', () => {
    const result = parseTideResponse(SAMPLE, '2026-12-11', 1)
    expect(result?.days[0].events).toHaveLength(1)
    expect(result?.days[0].tideRange).toBe('large')
  })

  it('DateTime 沒帶時區時補上台灣時區', () => {
    const json = cwaResponse([
      {
        Date: '2026-12-10',
        TideRange: '小',
        Time: [{ DateTime: '2026-12-10T04:12:00', Tide: '乾潮' }],
      },
    ])
    expect(parseTideResponse(json, '2026-12-10')?.days[0].events[0]).toEqual({
      time: '2026-12-10T04:12:00+08:00',
      type: 'low',
      heightCm: null,
    })
  })

  it('結構不符時回傳 null', () => {
    expect(parseTideResponse({ records: {} }, '2026-12-10')).toBeNull()
    expect(parseTideResponse(null, '2026-12-10')).toBeNull()
  })
})

describe('taipeiToday', () => {
  it('以台灣時間決定日期（UTC 前一天晚上 16:00 後已是台灣的隔天）', () => {
    expect(taipeiToday(new Date('2026-12-09T16:30:00Z'))).toBe('2026-12-10')
    expect(taipeiToday(new Date('2026-12-09T15:30:00Z'))).toBe('2026-12-09')
  })
})

describe('distanceMeters', () => {
  it('龍洞岩場到龍洞南口潛點約 700 公尺', () => {
    const d = distanceMeters(25.1085, 121.9215, 25.102, 121.921)
    expect(d).toBeGreaterThan(650)
    expect(d).toBeLessThan(750)
  })
})

describe('getTideForecast', () => {
  afterEach(() => vi.unstubAllGlobals())

  function mockEnv() {
    const store = new Map<string, string>()
    return {
      store,
      env: {
        CWA_API_KEY: 'test-key',
        CACHE: {
          get: vi.fn(async (key: string) => store.get(key) ?? null),
          put: vi.fn(async (key: string, value: string) => void store.set(key, value)),
        },
      } as unknown as Env,
    }
  }

  const now = new Date('2026-12-10T01:00:00Z') // 台灣時間 12/10 09:00

  it('成功時寫入快取，第二次不再呼叫 CWA', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(SAMPLE), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const { env, store } = mockEnv()

    const first = await getTideForecast(env, 'N00400', now)
    const second = await getTideForecast(env, 'N00400', now)

    expect(first?.days[0].date).toBe('2026-12-10')
    expect(second).toEqual(first)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(store.has('tide:N00400:2026-12-10')).toBe(true)
    const calledUrl = new URL(fetchMock.mock.calls[0][0] as unknown as string)
    expect(calledUrl.searchParams.get('LocationId')).toBe('N00400')
  })

  it('CWA 失敗時回傳 null 且不寫入快取', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('error', { status: 500 }))
    )
    const { env, store } = mockEnv()

    expect(await getTideForecast(env, 'N00400', now)).toBeNull()
    expect(store.size).toBe(0)
  })
})
