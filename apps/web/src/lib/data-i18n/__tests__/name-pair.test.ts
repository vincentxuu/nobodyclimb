import type { CragRoute } from '@/lib/crag-data'
import { localizeCragRoutes, localizeNamePair } from '@/lib/data-i18n'

describe('岩區、路線名稱依語系決定主副名', () => {
  it('英文、韓文：英文名為主，原名為輔', () => {
    expect(localizeNamePair('en', '左翼', 'Left Wing')).toEqual({
      primary: 'Left Wing',
      secondary: '左翼',
    })
    expect(localizeNamePair('ko', '校門口', 'School Gate')).toEqual({
      primary: 'School Gate',
      secondary: '校門口',
    })
  })

  it('繁中、簡中、日文：原名為主，英文名為輔', () => {
    for (const locale of ['zh', 'zh-CN', 'ja']) {
      expect(localizeNamePair(locale, '左翼', 'Left Wing')).toEqual({
        primary: '左翼',
        secondary: 'Left Wing',
      })
    }
  })

  it('沒有英文名或英文名與原名相同時維持原名，不重複顯示', () => {
    expect(localizeNamePair('en', '左翼', '')).toEqual({ primary: '左翼', secondary: '' })
    expect(localizeNamePair('en', 'Lucid Dreaming', 'Lucid Dreaming')).toEqual({
      primary: 'Lucid Dreaming',
      secondary: 'Lucid Dreaming',
    })
  })

  it('沒有對照檔（繁中）時路線名也照規則處理', () => {
    const route = { id: 'r1', name: '左翼', nameEn: 'Left Wing' } as CragRoute
    expect(localizeCragRoutes([route], [], 'en')[0]).toMatchObject({
      name: 'Left Wing',
      nameEn: '左翼',
    })
    expect(localizeCragRoutes([route], [], 'zh')[0]).toMatchObject({
      name: '左翼',
      nameEn: 'Left Wing',
    })
  })
})
