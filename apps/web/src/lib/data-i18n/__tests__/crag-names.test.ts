import { loadCragNameOverlays, localizeCragName } from '../index'

const ZH_NAME = '龍洞'
const ZH_LOCATION = '新北市貢寮區龍洞灣'

async function localize(locale: string, name = ZH_NAME, location = ZH_LOCATION) {
  const overlays = await loadCragNameOverlays(locale)
  return localizeCragName(overlays, 'longdong', locale, name, location)
}

describe('岩場名稱在地化', () => {
  it('繁中：主標原文，副標英文名', async () => {
    expect(await localize('zh')).toEqual({
      name: '龍洞',
      secondaryName: 'Long Dong',
      location: ZH_LOCATION,
    })
  })

  it('英文：主標英文名，副標原文（到現場對得上路標）', async () => {
    expect(await localize('en')).toEqual({
      name: 'Long Dong',
      secondaryName: '龍洞',
      location: 'Longdong Bay, Gongliao District, New Taipei City',
    })
  })

  it('韓文：主標韓文名，副標原文', async () => {
    expect(await localize('ko')).toEqual({
      name: '롱동',
      secondaryName: '龍洞',
      location: '신베이시 궁랴오구 롱동만',
    })
  })

  it('日文：主標日文漢字，副標英文名', async () => {
    expect(await localize('ja')).toEqual({
      name: '龍洞',
      secondaryName: 'Long Dong',
      location: '新北市貢寮区龍洞湾',
    })
  })

  it('簡中：主標簡體，副標英文名', async () => {
    expect(await localize('zh-CN')).toEqual({
      name: '龙洞',
      secondaryName: 'Long Dong',
      location: '新北市贡寮区龙洞湾',
    })
  })

  it('原文改過（對照檔過期）時退回原文，不顯示過期譯名', async () => {
    const result = await localize('en', '龍洞岬', '新北市貢寮區')
    expect(result).toEqual({ name: '龍洞岬', secondaryName: '', location: '新北市貢寮區' })
  })

  it('沒有對照的岩場維持原文', async () => {
    const overlays = await loadCragNameOverlays('en')
    expect(localizeCragName(overlays, 'unknown', 'en', '新岩場', '某地')).toEqual({
      name: '新岩場',
      secondaryName: '',
      location: '某地',
    })
  })

  it('日文對照檔缺漏、只剩英文時，主副標不重複', async () => {
    const enOnly = await loadCragNameOverlays('en')
    expect(localizeCragName(enOnly, 'longdong', 'ja', '龍洞', ZH_LOCATION).secondaryName).toBe('')
  })
})
