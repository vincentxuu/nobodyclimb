import { SignJWT } from 'jose'
import { describe, expect, it, vi } from 'vitest'
import { trainingRoutes } from '../../../routes/training'
import type { Env } from '../../../types'
import { AITrainingService, readTrainingPlan } from '../training'

const week = (notes: string) => ({
  days: Array.from({ length: 3 }, () => ({
    title: '計畫',
    description: '描述',
    duration: 45,
    exercises: [{ name: '練習', notes }],
  })),
})
const restricted = week('Campus Board')
const allowed = week('一般')
const secret = crypto.randomUUID()
function setup(age: string | null, total = 6) {
  const stored: string[] = []
  const state = { age, failAgeRead: false, plans: [] as string[] }
  const run = vi.fn(async () => ({ response: JSON.stringify(restricted) }))
  const env = {
    JWT_ISSUER: 'test',
    JWT_SECRET: secret,
    AI: { run },
    DB: {
      prepare(sql: string) {
        return {
          bind(...params: unknown[]) {
            return {
              first: async () => {
                if (sql.includes('SELECT 1 FROM users')) return { active: 1 }
                if (sql.includes('climber_privacy_settings') && state.failAgeRead)
                  throw new Error('unavailable')
                if (sql.includes('LEFT JOIN climber_privacy_settings'))
                  return { age_band: state.age }
                if (sql.includes('climber_privacy_settings'))
                  return state.age ? { age_band: state.age } : null
                if (sql.includes('SELECT * FROM ai_training_plans') && state.plans[0])
                  return { plan_content: state.plans[0], difficulty_level: 2 }
                if (sql.includes('as total FROM user_route_ascents')) return { total }
                return null
              },
              all: async () => {
                if (sql.includes('climber_privacy_settings') && state.failAgeRead)
                  throw new Error('unavailable')
                return {
                  results: state.plans.map((plan_content) => ({
                    plan_content,
                    ...(sql.includes('climber_privacy_settings') ? { age_band: state.age } : {}),
                  })),
                }
              },
              run: async () => {
                if (sql.includes('INSERT INTO ai_training_plans')) stored.push(params[5] as string)
                return { meta: { changes: 1 } }
              },
            }
          },
        }
      },
    },
  } as unknown as Env
  async function get(path: string, auth = true) {
    const jwt = await new SignJWT({ sub: 'alice' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('test')
      .sign(new TextEncoder().encode(secret))
    const res = await trainingRoutes.request(
      path,
      { headers: auth ? { Authorization: 'Bearer ' + jwt } : {} },
      env
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toContain('no-store')
    return res.json()
  }
  return { state, stored, run, service: new AITrainingService(env), get }
}

describe('訓練計畫依當下年齡段過濾', () => {
  it.each(['under_18', 'unknown', null])('不回傳或寫入受限 AI 計畫（%s）', async (age) => {
    const { service, stored, run } = setup(age)
    const result = await service.generatePlan('alice', 'PGB', 2, false)
    expect(run).toHaveBeenCalledTimes(1)
    expect(result.source).toBe('template')
    expect(stored).toHaveLength(1)
    expect(JSON.stringify([run.mock.calls, stored, result])).not.toMatch(/校園板|campus/i)
    expect(service.getRelevantExercises('PGS').some((x) => x.category === 'campus_board')).toBe(
      false
    )
    expect(
      service.getRelevantExercises('PGS', true).some((x) => x.category === 'campus_board')
    ).toBe(true)
  })
  it('當資料不足時仍使用已過濾模板', async () => {
    const { service, stored, run } = setup('under_18', 0)
    await service.generatePlan('alice', 'PGB', 2, false)
    expect(run).not.toHaveBeenCalled()
    expect(stored).toHaveLength(1)
    expect(stored[0]).not.toContain('校園板')
  })
  it('成年後可讀原計畫，年齡段更新後不再回傳舊內容', async () => {
    const { state, service, get, run, stored } = setup('adult')
    state.plans = [JSON.stringify(restricted)]
    expect((await service.generatePlan('alice', 'PGB', 2, false)).source).toBe('cache')
    expect((await get('/ai/plan')).data).toHaveLength(1)
    expect((await get('/plan/PGB')).ai_available).toBe(true)
    expect(JSON.stringify(await get('/plan/PGB', false))).not.toContain('校園板')
    state.age = 'under_18'
    const result = await service.generatePlan('alice', 'PGB', 2, false)
    expect(result.source).toBe('template')
    expect(JSON.stringify(result)).not.toMatch(/校園板|Campus/)
    expect(run).not.toHaveBeenCalled()
    expect(stored).toHaveLength(0)
    expect((await get('/plan/PGB')).ai_available).toBe(false)
    state.plans.push(JSON.stringify(allowed), 'invalid')
    expect((await get('/ai/plan')).data).toEqual([{ plan_content: allowed }])
  })
  it('產生中的年齡段變更也生效', async () => {
    const { state, service, run, stored } = setup('adult')
    run.mockImplementationOnce(async () => {
      state.age = 'under_18'
      return { response: JSON.stringify(restricted) }
    })
    const result = await service.generatePlan('alice', 'PGB', 2, false)
    expect(result.source).toBe('template')
    expect(JSON.stringify([result, stored])).not.toMatch(/校園板|Campus/)
  })
  it('年齡查詢失敗且模型無法回覆時仍排除受限練習', async () => {
    const { state, get, service, run, stored } = setup('adult')
    state.failAgeRead = true
    state.plans = [JSON.stringify(restricted)]
    expect((await get('/ai/plan')).data).toEqual([])
    expect(JSON.stringify(await get('/plan/PGB'))).not.toContain('校園板')
    run.mockRejectedValueOnce(new Error('unavailable'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const result = await service.generatePlan('alice', 'PGB', 2, true)
      expect(result.source).toBe('template')
      expect(run).toHaveBeenCalledTimes(1)
      expect(JSON.stringify([result, stored])).not.toMatch(/校園板|Campus/)
    } finally {
      error.mockRestore()
    }
  })
  it('檢查解碼後的內容', () => {
    const escaped = JSON.stringify(week('校園板')).replaceAll('校園板', '\\u6821\\u5712\\u677f')
    expect(readTrainingPlan(escaped, false)).toBeNull()
    expect(readTrainingPlan(escaped, true)).toEqual(week('校園板'))
  })
})
