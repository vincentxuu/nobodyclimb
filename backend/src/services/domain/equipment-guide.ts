import type { AIAskRequest } from '../../types'
import { toTraditionalChinese } from '../../utils/opencc'

// 站內「第一次攀岩」與「岩館指南」的行前清單，租借和課程內容以場館回覆為準。
const guides = {
  zh: {
    personal:
      '第一次到岩館，穿方便活動的衣服，可以帶水壺、毛巾和替換衣物。先確認租借選項，不必一次買齊裝備。',
    shoes: '攀岩鞋可以先問岩館有沒有你的尺寸。想穿襪子試鞋，可以帶一雙薄襪。',
    boulder: '室內抱石可以先問場館的用粉規定，鎂粉和粉袋依需要準備。',
    rope: '如果報名頂繩體驗，另請確認課程是否提供安全吊帶，穿戴和操作請由現場教練指導。',
    rent: '預約時一起確認哪些器材包含在體驗費裡、哪些需要另外付租金。',
  },
  'zh-CN': {
    personal:
      '第一次到岩馆，穿方便活动的衣服，可以带水壶、毛巾和替换衣物。先确认租借选项，不必一次买齐装备。',
    shoes: '攀岩鞋可以先问岩馆有没有你的尺码。想穿袜子试鞋，可以带一双薄袜。',
    boulder: '室内抱石可以先问场馆的用粉规定，镁粉和粉袋按需准备。',
    rope: '如果报名顶绳体验，另请确认课程是否提供安全吊带，穿戴和操作请由现场教练指导。',
    rent: '预约时一起确认哪些器材包含在体验费里、哪些需要另外付租金。',
  },
}

// 只接受一個完整的入門問題，特定地點、個別器材、操作或混合請求都交回原流程。
const subject =
  /^(?:請問)?我?(第一次|新手|初學者|入門)?(?:去|到|玩|體驗)?(室內)?(攀岩館|岩館|攀岩|抱石|頂繩|繩攀)(新手|初學者|入門)?,?(.+)$/
const packing =
  /^(?:應該)?(?:需要|要|得)?(?:準備|帶|自備|租借|租|買|購買)些?(?:什麼|哪些)(?:基本)?(?:裝備|器材|東西|物品)?$/
const equipment =
  /^(?:(?:需要|要|有|可以租借?)(?:什麼|哪些)(?:基本)?(?:裝備|器材)|(?:基本)?(?:裝備|器材)(?:清單|有哪些|有什麼|可以租嗎|要自己買嗎))$/

export function equipmentGuide(request: AIAskRequest): string | null {
  const { query, locale = 'zh' } = request
  if (locale !== 'zh' && locale !== 'zh-CN') return null
  if (request.chat_history?.length || request.climbed_route_ids?.length || query.length > 80) {
    return null
  }
  const text = query
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[?。!]+$/, '')
  const match = subject.exec(toTraditionalChinese(text))
  if (!match) return null
  const [, prefix, indoor, activity, suffix, question] = match
  if (!prefix && !suffix && !indoor && !activity.endsWith('館')) return null
  if (!packing.test(question) && !equipment.test(question)) return null

  const guide = guides[locale]
  const items = [guide.shoes]
  if (!activity.includes('繩')) items.push(guide.boulder)
  if (activity !== '抱石') items.push(guide.rope)
  return [guide.personal, items.map((item) => '- ' + item).join('\n'), guide.rent].join('\n\n')
}
