import { SITE_URL } from '@/lib/constants'
import { buildLocalizedAlternates, buildLocalizedUrl } from '@/lib/i18n-metadata'

describe('各語系 canonical', () => {
  it('canonical 指向當前語系，不一律指向繁中', () => {
    expect(buildLocalizedAlternates('ko', '/crag/longdong').canonical).toBe(
      `${SITE_URL}/ko/crag/longdong`
    )
    expect(buildLocalizedAlternates('zh-CN', '/crag').canonical).toBe(`${SITE_URL}/zh-CN/crag`)
  })

  it('繁中為預設語言，不加 prefix；未知語系視為繁中', () => {
    expect(buildLocalizedUrl('zh', '/gym/1')).toBe(`${SITE_URL}/gym/1`)
    expect(buildLocalizedUrl('xx', '/gym/1')).toBe(`${SITE_URL}/gym/1`)
  })

  it('languages 列出所有語系與 x-default', () => {
    const { languages } = buildLocalizedAlternates('en', '/crag')
    expect(Object.keys(languages).sort()).toEqual(
      ['en', 'ja', 'ko', 'x-default', 'zh-CN', 'zh-TW'].sort()
    )
  })
})
