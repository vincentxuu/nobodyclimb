import { describe, expect, it } from 'vitest'
import { SkillResolver } from '../skills/resolver'

async function resolver() {
  const skills = new SkillResolver()
  const results = [
    {
      slug: 'profile',
      description: '當使用者問我的、完攀時觸發。需登入。',
      allowedToolsJson: '["user_profile"]',
    },
    {
      slug: 'goals',
      description: '當使用者說目標、挑戰、進度時觸發。需登入。',
      allowedToolsJson: '["manage_goals"]',
    },
    {
      slug: 'recommend',
      source: 'builtin',
      description: '當使用者說推薦、適合時觸發。需登入。',
      allowedToolsJson: '["recommend_agent"]',
    },
    {
      slug: 'coaching',
      source: 'builtin',
      description: '當使用者說訓練、練習時觸發。需登入。',
      allowedToolsJson: '["coaching_agent"]',
    },
  ]
  await skills.load({
    prepare: () => ({ all: async () => ({ results }) }),
  } as unknown as D1Database)
  return skills
}

describe('攀岩目標路由', () => {
  it.each([
    '我希望明年三月前可以完攀 5.12a',
    '我的目標是每週練習兩次',
    '設定今年完攀 5.11b 的目標，並推薦路線',
    '幫我把訓練進度改成 3 次',
    '幫我將每週練習的目標標記為達成，推薦下一步',
    '帮我创建目标，明年完成 5.11b',
    'Create a climbing goal for 5.11b',
    'Update my training goal and recommend routes',
    '今年中に5.11bを登る目標を設定してください',
    '올해 5.11b 등반 목표를 설정해 줘',
  ])('載入目標工具且不直接轉派：%s', async (query) => {
    const skills = await resolver()
    expect(skills.getRequiredTools(skills.resolve(query, true))).toContain('manage_goals')
    expect(skills.findDirectRoute(query, true, ['coaching_agent', 'recommend_agent'])).toBeNull()
    expect(skills.resolve(query, false)).toEqual([])
  })
  it.each([
    '請建議如何安排訓練進度',
    '如何改善訓練進度',
  ])('詢問建議不誤判成修改：%s', async (query) => {
    const skills = await resolver()
    expect(skills.findDirectRoute(query, true, ['coaching_agent'])?.slug).toBe('coaching')
    expect(skills.getRequiredTools(skills.resolve(query, false))).toEqual([])
  })
  it('查詢完攀紀錄不額外載入目標工具', async () => {
    const skills = await resolver()
    expect(skills.getRequiredTools(skills.resolve('我的完攀紀錄', true))).toEqual(['user_profile'])
  })
  it('推薦問句提到目標仍直接交給推薦子 agent', async () => {
    const skills = await resolver()
    expect(
      skills.findDirectRoute('推薦適合我目標難度的路線', true, ['recommend_agent'])?.slug
    ).toBe('recommend')
  })
})
