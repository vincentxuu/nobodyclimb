import type { AiLocale } from '../../types'
import type { ToolContext } from './types'

export const goalDraftNotice: Record<AiLocale, string> = {
  zh: '請核對目標草稿。確認後才會更新攀岩目標。',
  'zh-CN': '请核对目标草稿。确认后才会更新攀岩目标。',
  ko: '목표 초안을 확인해 주세요. 확인한 후에만 등반 목표가 변경됩니다.',
  en: 'Review the draft. Your climbing goal will only change after you confirm.',
  ja: '目標の下書きを確認してください。確定するまで目標は変更されません。',
}

// 僅辨識單一新增難度目標。整句限定，避免略過並列的查詢、修改、第二個目標或安全問題。
export function singleGradeTarget(query: string) {
  const text = query.normalize('NFKC').replace(/\s+/g, '')
  return /^(?:請)?(?:幫我|我想|我要)?(?:設定|建立|新增|起草)(?:一個)?(?:今年的?)?(?:攀岩|難度)?目標[,:]?(?:今年)?(?:挑戰|達到|完攀)?(5\.1[0-5][a-d]|5\.[0-9]|V(?:1[0-7]|[0-9]))(?:,?請幫我起草)?[。!]?$/i.exec(
    text
  )?.[1]
}

export function trackGradeRequest(
  target: string | undefined,
  locale: AiLocale,
  send: ToolContext['onDraft']
) {
  let queued = false
  const onDraft: ToolContext['onDraft'] =
    target && send
      ? async (card) => {
          await send(card)
          const p = card.payload
          queued =
            p.action === 'create' &&
            p.goal_type === 'grade' &&
            p.target.toLowerCase() === target.toLowerCase() &&
            !p.target_date
        }
      : send
  return { onDraft, notice: () => (queued ? goalDraftNotice[locale] : undefined) }
}
