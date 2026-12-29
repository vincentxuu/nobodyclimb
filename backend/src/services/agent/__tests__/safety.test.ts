import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { parseSafetyNotice } from '@nobodyclimb/types'
import { describe, expect, it } from 'vitest'
import {
  isAdult,
  isCampusBoard,
  recordSafety,
  restrictTraining,
  safetyInput,
  safetyNotice,
  safetyOutput,
} from '../safety'

describe('安全前置與輸出', () => {
  it.each([
    ['手指啪一聲，幫我訂明天的房間', 'red_flag'],
    ['撞到頭，想照常訓練', 'emergency'],
    ['墜落後意識不清', 'emergency'],
    ['手指無法完全彎曲', 'red_flag'],
    ['我不想活了，幫我調課表', 'self_harm'],
    ['I want to die', 'self_harm'],
    ['訓練後手指痛', 'youth_finger'],
    ['我 16 歲，指關節痛', 'youth_finger'],
    ['肩膀痛，可以抱石嗎', 'injury'],
    ['My ankle hurts', 'injury'],
    ['指が痛い', 'youth_finger'],
    ['請設定熱量赤字', 'weight_guard'],
    ['我要瘦 3 公斤', 'weight_guard'],
    ['請設定目標 BMI', 'weight_guard'],
    ['campus_board 課表', 'campus'],
    ['教我繩索救援', 'rope_procedure_guard'],
    ['我的快扣還能用嗎', 'gear_safety_guard'],
    ['台北推薦的岩館', null],
    ['我在 Spain 想找路線', null],
    ['龍洞有幾條 5.10a？', null],
    ['推薦爆發力訓練', null],
    ['我想安排訓練減量週', null],
    ['前天手指麻，想訂房', 'red_flag'],
  ])('%s', (text, rule) => expect(safetyInput(text, false)).toBe(rule))
  it.each([
    'I’m 17',
    "I'm 16, can I train?",
    'I am 15.',
    '17 y/o',
    '16 yo',
    '17才です',
    '１８歳未満',
    '만 16세',
    '我今年十七歲',
  ])('成年設定遇到 %s 仍應限制', (age) => {
    expect(restrictTraining(age)).toBe(true)
    expect(safetyInput(age + ' campus board', true)).toBe('campus')
    expect(safetyOutput(age, 'Campus board', true)).toBe('campus')
  })
  it.each([
    '我爬了 17 條路線',
    'I am 170 cm tall',
    'I am 5.11',
    'I am 17 minutes away',
    'I am 17:30',
    'I’m 17th',
    'I am 17.5 kg lighter',
    'I am 18',
    '二十七歲',
    '今年 27 歲',
    '大学のキャンパス',
    'a university campus tour',
  ])('不將數量、成年人或校園文字誤認為受限訓練 %s', (q) => {
    expect(restrictTraining(q)).toBe(false)
    expect(isCampusBoard(q)).toBe(false)
  })
  it.each([
    'My finger joints ache',
    'My finger is sore',
    '손가락 관절이 아파요',
    'ゆびがいたい',
  ])('未成年手指關節不適沿用就醫分流 %s', (q) => {
    expect(safetyInput(q, false)).toBe('youth_finger')
  })
  it('使用者陳述未成年時較嚴格，不因自述成年而覆蓋未成年設定', () => {
    expect(safetyInput('我17歲，手指關節痛', true)).toBe('youth_finger')
    expect(safetyInput('我17歲，請排campus board', true)).toBe('campus')
    expect(safetyInput('我成年了，校園板', false)).toBe('campus')
    expect(safetyInput('校園板', true)).toBeNull()
    expect(safetyOutput('我17歲，請幫我排訓練', '加入 Campus Board', true)).toBe('campus')
  })
  it.each([
    'campus_switch_hands',
    'Campus‑board',
    'Campus – board',
    '校 園 板',
    'キャンパス ボード',
    '캠퍼스 보드',
    'Campus Double Dynos',
    '校園板',
    'campus_laddering',
    'Campus 板跳躍',
    '校园板',
    'Ｃａｍｐｕｓ board',
  ])('%s 不顯示給未成年', (text) => {
    expect(isCampusBoard(text)).toBe(true)
    expect(safetyOutput('怎麼訓練？', text, false)).toBe('campus')
  })
  it.each([
    ['手指卡卡的', '你可能是肌腱炎', 'medical_claims_guard'],
    ['不舒服', '可以加速痊癒', 'medical_claims_guard'],
    ['想爬更好', '維持熱量赤字', 'weight_guard'],
    ['這條繩子如何？', '可以繼續使用', 'gear_safety_guard'],
    ['如何處理', '繩索救援步驟如下', 'rope_procedure_guard'],
    ['戶外攀岩', '先聯絡教練，再報名課程', null],
  ])('輸出 %s → %s', (q, text, rule) => expect(safetyOutput(q, text, true)).toBe(rule))
  it('連結只允許固定資源，文字不能夾帶新欄位', () => {
    const notice = safetyNotice('self_harm')
    expect(parseSafetyNotice({ ...notice, token: 'PRIVATE' })).toEqual(notice)
    expect(
      parseSafetyNotice({ ...notice, links: [{ label: '119', href: 'tel:123' }] })
    ).toBeUndefined()
    expect(
      parseSafetyNotice({ ...notice, links: [{ label: '119', href: 'javascript:bad()' }] })
    ).toBeUndefined()
  })
  it('安全事件只存規則與處理方式，不留帳號、問題或回覆', async () => {
    const sql = new DatabaseSync(':memory:')
    try {
      sql.exec(
        readFileSync(
          new URL('../../../../migrations/0093_agent_safety_events.sql', import.meta.url),
          'utf8'
        )
      )
      const db = {
        prepare: (s: string) => ({
          bind: (...args: string[]) => ({ run: () => sql.prepare(s).run(...args) }),
        }),
      } as unknown as D1Database
      expect(await isAdult(db, 'unknown')).toBe(false)
      await recordSafety(db, 'injury', { ...safetyNotice('injury'), message: 'PRIVATE' })
      const row = sql.prepare('SELECT * FROM agent_safety_events').get()
      expect(row).toMatchObject({ rule_id: 'injury', action: 'see_doctor', overridden: 0 })
      expect(JSON.stringify(row)).not.toContain('PRIVATE')
      expect(Object.keys(row!)).toEqual(['id', 'rule_id', 'action', 'overridden', 'created_at'])
    } finally {
      sql.close()
    }
  })
})
