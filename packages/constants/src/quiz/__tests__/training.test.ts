import { describe, expect, it } from 'vitest'
import { getTrainingPlan, TRAINING_PLANS } from '../training'

describe('年齡段與訓練模板', () => {
  it('未確認成年時涵蓋所有人格並保留三天與既有練習', () => {
    for (const original of Object.values(TRAINING_PLANS)) {
      const plan = getTrainingPlan(original.typeCode)
      expect(JSON.stringify(plan)).not.toMatch(/校[園园]板|campus/i)
      expect(plan.weeks).toHaveLength(4)
      for (const [i, week] of plan.weeks.entries()) {
        expect(week.days.map((day) => day.dayNumber)).toEqual([1, 2, 3])
        for (const [j, day] of week.days.entries()) {
          expect(day.title).toBeTruthy()
          expect(day.exercises.length).toBeGreaterThan(0)
          for (const exercise of day.exercises) {
            expect(original.weeks[i].days[j].exercises).toContainEqual(exercise)
          }
        }
      }
    }
  })

  it('預設篩選不改動成年人的模板', () => {
    expect(getTrainingPlan('PGB').weeks[1].days[0].title).not.toContain('校園板')
    expect(getTrainingPlan('PGB', true).weeks[1].days[0].title).toBe('校園板入門')
  })
})
