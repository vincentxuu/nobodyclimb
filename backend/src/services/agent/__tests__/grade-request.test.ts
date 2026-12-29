import type { GoalDraftCard } from '@nobodyclimb/schemas'
import { describe, expect, it, vi } from 'vitest'
import { goalDraftNotice, singleGradeTarget, trackGradeRequest } from '../grade-request'

const card: GoalDraftCard = {
  id: 'draft',
  module: 'goals',
  operation_id: 'operation',
  approval_token: 'approval',
  expires_at: '2027-02-02T00:00:00Z',
  payload: { action: 'create', goal_type: 'grade', title: '挑戰', target: '5.11b' },
}

describe('單一目標卡片收尾', () => {
  it.each([
    ['我想設定一個目標，今年挑戰 5.11b，請幫我起草', '5.11b'],
    ['幫我設定今年的攀岩目標，挑戰 5.10a', '5.10a'],
    ['請幫我新增難度目標：V4！', 'V4'],
    ['起草目標 5.9', '5.9'],
  ])('辨識 %s', (query, target) => expect(singleGradeTarget(query)).toBe(target))

  it.each([
    '設定目標 V4，並推薦三條路線',
    '設定目標 5.11b、5.12c',
    '設定目標 5.11b，幫我排課表',
    '手受傷，設定目標 5.11b',
    '設定目標 5.11b，可以嗎？',
    '設定目標 5.11b 之前先問我',
    '更新目標 V3',
    '不要新增目標 V4',
    '建立目標 V4，明年 2 月完成',
    '新增目標 5.11b 或 V5',
  ])('不提前結束 %s', (query) => expect(singleGradeTarget(query)).toBeUndefined())

  it('等待卡片交付才回傳固定提示', async () => {
    const send = vi.fn(async () => undefined)
    const tracked = trackGradeRequest('5.11b', 'en', send)
    const pending = tracked.onDraft?.(card)
    expect(tracked.notice()).toBeUndefined()
    await pending
    expect(send).toHaveBeenCalledWith(card)
    expect(tracked.notice()).toBe(goalDraftNotice.en)
  })
  it('未啟用、其他意圖、卡片難度不符或未交付都不可提前結束', async () => {
    expect(trackGradeRequest('5.11b', 'zh', undefined).onDraft).toBeUndefined()
    for (const target of [undefined, 'V4']) {
      const tracked = trackGradeRequest(target, 'zh', async () => undefined)
      await tracked.onDraft?.(card)
      expect(tracked.notice()).toBeUndefined()
    }
    const failed = trackGradeRequest('5.11b', 'zh', async () => {
      throw new Error('offline')
    })
    await expect(failed.onDraft?.(card)).rejects.toThrow('offline')
    expect(failed.notice()).toBeUndefined()
  })
})
