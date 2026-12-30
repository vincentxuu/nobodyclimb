import { describe, expect, it, vi } from 'vitest'
import { prepareDirectSkill, readSkillBody, skillPromptCost } from '../skills/loader'
import { SkillResolver } from '../skills/resolver'
import type { ResolvedSkill } from '../skills/types'

const skill = (slug: string, body: string | null = null): ResolvedSkill => ({
  scope: 'org',
  skillId: slug,
  slug,
  displayName: null,
  versionId: slug,
  versionNumber: 1,
  name: slug,
  description: '簡介',
  body,
  allowedTools: ['search_routes'],
  contentHash: 'test',
  tokenCount: 1,
  source: 'builtin',
})
function bucket(files: Record<string, string>) {
  const get = vi.fn(async (key: string) =>
    files[key] === undefined ? null : { text: async () => files[key] }
  )
  return { storage: { get } as unknown as R2Bucket, get }
}
describe('技能注入預算', () => {
  const resolver = new SkillResolver()
  it.each([
    ['一般正文', 'PRIVATE_BODY'],
    ['外部參照', '@reference(PRIVATE_FILE)'],
    ['超長正文', '岩'.repeat(1501)],
    ['空正文', ''],
    ['沒有正文', null],
  ] as const)('個人技能的%s與替代摘要均不進入系統提示或共用儲存', async (_, body) => {
    const { storage, get } = bucket({
      'skills/hidden/SKILL.md': 'PRIVATE_SAME_SLUG',
      'skills/hidden/PRIVATE_FILE': 'PRIVATE_REFERENCE',
    })
    const personal = {
      ...skill('hidden', body),
      name: 'PRIVATE_NAME',
      displayName: 'PRIVATE_DISPLAY',
      description: 'PRIVATE_DESCRIPTION',
      scope: 'personal',
      source: 'custom',
      allowedTools: ['weather'],
    }
    const result = await resolver.prepareSkillContext(storage, [personal])
    expect(get).not.toHaveBeenCalled()
    expect(result).toEqual({
      prompt: '',
      trace: { entries: [{ index: 0, mode: 'omitted' }], estimated_tokens: 0 },
    })
    expect(resolver.getRequiredTools([personal])).toEqual(['weather'])
  })

  it('略過個人技能不占用內建技能預算、改變分隔或錯置追蹤索引', async () => {
    const { storage, get } = bucket({})
    const first = skill('public')
    const second = skill('other')
    const personal = { ...skill('other', 'PRIVATE'), scope: 'personal' }
    const result = await resolver.prepareSkillContext(storage, [first, personal, second])
    expect(result.prompt).toBe('- **public**：簡介\n- **other**：簡介')
    expect(result.trace.entries).toEqual([
      { index: 0, mode: 'summary', reason: 'missing' },
      { index: 1, mode: 'omitted' },
      { index: 2, mode: 'summary', reason: 'missing' },
    ])
    expect(result.trace.estimated_tokens).toBe(skillPromptCost(result.prompt))
    expect(get.mock.calls).toEqual([['skills/public/SKILL.md'], ['skills/other/SKILL.md']])
  })
  it('子助理直達路徑接受邊界，超限整份略過', async () => {
    const { storage } = bucket({
      'skills/a/SKILL.md': '岩'.repeat(1500),
      'skills/b/SKILL.md': '岩'.repeat(1501),
    })
    expect(await readSkillBody(storage, 'a')).toEqual({ body: '岩'.repeat(1500) })
    expect(await readSkillBody(storage, 'b')).toEqual({ reason: 'body_limit' })
  })
  it('參考檔以展開後的內容計算，超限後不讀其他檔案', async () => {
    const { storage, get } = bucket({ 'skills/a/large': 'a'.repeat(5000) })
    const skills = [skill('a', '開始 @reference(large) @reference(other) 結尾')]
    const { prompt, trace } = await resolver.prepareSkillContext(storage, skills)
    expect(get).toHaveBeenCalledTimes(1)
    expect(trace.entries[0].reason).toBe('body_limit')
    expect(prompt).toBe('- **a**：簡介')
  })
  it('受管技能只讀取共用檔案，保留舊版個人技能目錄的隱私', async () => {
    const { storage, get } = bucket({
      'skills/personal/SKILL.md': '簡介 @reference(references/terms.md)',
      'skills/personal/references/terms.md': '名詞',
      'skills/personal/alice/training/SKILL.md': '私人內容',
    })
    expect(await readSkillBody(storage, 'personal')).toEqual({ body: '簡介 名詞' })
    get.mockClear()
    expect(await readSkillBody(storage, 'personal', '@reference(alice/training/SKILL.md)')).toEqual(
      { reason: 'unavailable' }
    )
    expect(await readSkillBody(storage, 'personal/alice/training')).toEqual({
      reason: 'unavailable',
    })
    expect(get).not.toHaveBeenCalled()
  })
  it('替換參考內容不展開替換符號，也不遞迴載入', async () => {
    const { storage } = bucket({
      'skills/a/SKILL.md': '@reference(x) @reference(x)',
      'skills/a/x': '$& @reference(y)',
    })
    expect(await readSkillBody(storage, 'a')).toEqual({ body: '$& @reference(y) $& @reference(y)' })
  })
  it('空白也占預算，資料庫內容超限不影響後面的技能', async () => {
    const { storage } = bucket({})
    const skills = [skill('a', ' '.repeat(5000) + 'tail'), skill('b', '保留')]
    const { prompt, trace } = await resolver.prepareSkillContext(storage, skills)
    expect(prompt).toBe('- **a**：簡介\n\n## b\n\n保留')
    expect(trace.entries[1].mode).toBe('body')
    expect(resolver.getRequiredTools(skills)).toEqual(['search_routes'])
  })
  it('包含標題、換行與降級摘要，依順序容納完整區塊', async () => {
    const skills = ['a', 'b', 'c', 'd'].map((s) => skill(s, s + '山'.repeat(1450)))
    const { prompt } = await resolver.prepareSkillContext(bucket({}).storage, skills)
    expect(prompt).toContain('b山')
    expect(prompt).not.toContain('c山')
    expect(prompt).toContain('- **c**：簡介')
    expect(new TextEncoder().encode(prompt).length).toBeLessThanOrEqual(9000)
  })
  it('純摘要路徑無法透過超長標題或描述繞過限制', async () => {
    expect(
      (
        await resolver.prepareSkillContext(bucket({}).storage, [
          { ...skill('a'), description: '岩'.repeat(1600) },
          skill('b'),
        ])
      ).prompt
    ).toBe('- **b**：簡介')
  })
})
describe('技能內容追蹤', () => {
  const resolver = new SkillResolver()
  it('同名技能仍按索引區分正文、缺檔、讀取失敗與超限，不洩漏提示', async () => {
    const { storage, get } = bucket({})
    get.mockRejectedValueOnce(new Error('PRIVATE'))
    const result = await resolver.prepareSkillContext(storage, [
      skill('a', 'PRIVATE'),
      skill('a'),
      skill('b'),
      skill('c', '岩'.repeat(1501)),
    ])
    expect(result.prompt.match(/PRIVATE/g)).toHaveLength(1)
    expect(result.trace.entries).toEqual([
      { index: 0, mode: 'body' },
      { index: 1, mode: 'summary', reason: 'unavailable' },
      { index: 2, mode: 'summary', reason: 'missing' },
      { index: 3, mode: 'summary', reason: 'body_limit' },
    ])
    expect(JSON.stringify(result.trace)).not.toContain('PRIVATE')
    expect(result.trace.estimated_tokens).toEqual(skillPromptCost(result.prompt))
  })
  it('分別保留正文降級和摘要無法放入的原因', async () => {
    const { storage } = bucket({})
    const result = await resolver.prepareSkillContext(storage, [
      skill('a', '岩'.repeat(1470)),
      skill('b', '山'.repeat(1470)),
      skill('c', '岩'.repeat(120)),
      { ...skill('d'), description: '岩'.repeat(1501) },
      { ...skill('e'), description: '岩'.repeat(120) },
    ])
    expect(result.trace.entries.slice(2)).toEqual([
      { index: 2, mode: 'summary', reason: 'section_limit' },
      { index: 3, mode: 'omitted', reason: 'missing', omission: 'summary_limit' },
      { index: 4, mode: 'omitted', reason: 'missing', omission: 'section_limit' },
    ])
  })
  it('子助理記錄實際採用的內建或外部內容', async () => {
    const { storage } = bucket({
      'skills/a/SKILL.md': 'PRIVATE',
      'skills/b/SKILL.md': '岩'.repeat(1501),
    })
    const ok = await prepareDirectSkill(storage, 'a', '內建')
    expect(ok.prompt).toBe('PRIVATE')
    expect(ok.trace.entries).toEqual([{ index: 0, mode: 'body' }])
    const limited = await prepareDirectSkill(storage, 'b', '內建')
    expect(limited.prompt).toBe('內建')
    expect(limited.trace).toEqual({
      estimated_tokens: 2,
      entries: [{ index: 0, mode: 'builtin', reason: 'body_limit' }],
    })
  })
})
