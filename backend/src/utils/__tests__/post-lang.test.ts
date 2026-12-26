import { describe, expect, it } from 'vitest'
import { postLangQuerySchema, resolvePostLang } from '../post-lang'

describe('文章列表語系', () => {
  it.each([
    [undefined, 'zh'],
    ['zh', 'zh'],
    ['zh-CN', 'zh'],
    ['ko', 'en'],
    ['en', 'en'],
    ['ja', 'ja'],
    ['all', undefined],
  ])('將 %s 對應到 %s', (lang, expected) => {
    expect(resolvePostLang(postLangQuerySchema.parse({ lang }).lang)).toBe(expected)
  })

  it('拒絕不支援的語系', () => {
    expect(postLangQuerySchema.safeParse({ lang: 'fr' }).success).toBe(false)
  })
})
