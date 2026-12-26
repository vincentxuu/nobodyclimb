import { goalDraftSchema } from '@nobodyclimb/schemas'
import { describe, expect, it } from 'vitest'

const create = { action: 'create', goal_type: 'grade', title: ' 目標 ', target: ' 5.12a ' }
const progress = { action: 'progress', goal_id: ' abc ', current_value: ' 0 ' }
const achieve = { action: 'achieve', goal_id: ' abc ' }

describe('目標草稿契約', () => {
  for (const draft of [create, progress, achieve]) {
    describe(draft.action, () => {
      it('接受必要欄位並清除前後空白', () => {
        expect(goalDraftSchema.parse(draft)).toEqual(
          Object.fromEntries(Object.entries(draft).map(([key, value]) => [key, value.trim()]))
        )
      })
      for (const key of Object.keys(draft)) {
        it.each([undefined, ' ', 123, null])(`拒絕 ${key} = %s`, (value) => {
          expect(goalDraftSchema.safeParse({ ...draft, [key]: value }).success).toBe(false)
        })
      }
      it.each([
        'user_id',
        'status',
        'approval_token',
        'actionX',
        draft === create ? 'goal_id' : 'title',
      ])('拒絕額外欄位 %s', (key) => {
        expect(goalDraftSchema.safeParse({ ...draft, [key]: 'x' }).success).toBe(false)
      })
    })
  }
  it('接受閏日', () => {
    expect(goalDraftSchema.safeParse({ ...create, target_date: '2024-02-29' }).success).toBe(true)
  })
  it.each([
    '2025-02-29',
    '2026-04-31',
    '2026-1-1',
    ' 2025-01-01',
    '2025-01-01T00:00:00Z',
    '2025-13-01',
  ])('拒絕無效日期 %s', (date) => {
    expect(goalDraftSchema.safeParse({ ...create, target_date: date }).success).toBe(false)
  })
  it.each(['volume', 'custom', 'route', 'invalid'])('檢查目標類型 %s', (type) => {
    expect(goalDraftSchema.safeParse({ ...create, goal_type: type, notes: ' ok ' }).success).toBe(
      type !== 'invalid'
    )
  })
  it('拒絕空白備註', () => {
    expect(goalDraftSchema.safeParse({ ...create, notes: '  ' }).success).toBe(false)
  })
  it('標記達成不能同時更新進度', () => {
    expect(goalDraftSchema.safeParse({ ...achieve, current_value: '5' }).success).toBe(false)
  })
})
