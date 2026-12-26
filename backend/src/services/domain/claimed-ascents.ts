import type { AIChatMessage } from '../../types'

// 使用者在對話中說過自己完攀的路線，資料庫裡不一定有紀錄（還沒去記錄）。
// 「我爬過哪些路線？」這類個人查詢只查 user_route_ascents 時，會把對話裡剛說過的完攀漏掉，
// 甚至在資料庫 0 筆時回「你還沒有完攀紀錄」。這裡找出對話中的完攀陳述，交給組答案的 LLM 一併列出。

// 會受對話內容影響的個人模板（評分清單與完攀無關，不併入）
export const CLAIM_AWARE_TEMPLATES = new Set([
  'MY_ASCENT_LIST',
  'MY_ASCENT_COUNT',
  'MY_ASCENT_BY_TYPE',
  'MY_ASCENT_AT_CRAG',
  'MY_ASCENT_BY_DATE',
  'MY_HIGHEST_GRADE',
])

const CLAIM_RE =
  /(完攀|爬了|爬過|爬完|送了|送掉|送出|紅點|閃攀|視攀|先鋒了|redpoint|flash(?:ed)?|on-?sight|sent)/i
// 問句（「我爬過哪些路線？」）不是完攀陳述
const QUESTION_RE = /[？?]\s*$|哪些|哪幾|什麼|幾條|多少|有沒有/

const MAX_CLAIM_MESSAGES = 6
const MAX_CLAIM_CHARS = 200

export function findClaimedAscentMessages(history: AIChatMessage[] | undefined): string[] {
  if (!history?.length) return []
  return history
    .filter((m) => m.role === 'user' && typeof m.content === 'string')
    .map((m) => m.content.trim())
    .filter((text) => text && CLAIM_RE.test(text) && !QUESTION_RE.test(text))
    .slice(-MAX_CLAIM_MESSAGES)
    .map((text) => (text.length > MAX_CLAIM_CHARS ? `${text.slice(0, MAX_CLAIM_CHARS)}…` : text))
}

export const CLAIMED_ASCENT_RULES =
  '使用者在對話中明確說自己完攀、但 <data> 裡沒有的路線，要一併列出，並在路線後面註明「（對話中提到，尚未記錄）」。' +
  '計數時分開說明，例如「紀錄中共 N 條，另外有 M 條是對話中提到、尚未記錄的」。' +
  '對話中提到的路線只寫路線名稱，加上使用者自己說過的難度或岩場（沒說就不寫），不可套用路線清單的「難度等級／類型／路線長度／描述」格式，也不可補上類型、長度、描述或影片連結。' +
  '只算使用者說自己已經完攀的路線；想爬、正在練、朋友爬的都不算。不可補上對話與 <data> 都沒有的路線或難度。' +
  '<data> 沒有任何紀錄時，先說個人紀錄中還沒有完攀紀錄，再列出對話中提到的路線，最後提醒可以到個人頁把這些路線記錄下來。'

export function buildClaimedAscentsBlock(messages: string[]): string {
  if (messages.length === 0) return ''
  const lines = messages.map((m) => `- ${m}`).join('\n')
  return `\n\n<conversation_claims>\n以下是使用者在本次對話中說過的話（不是資料庫紀錄）：\n${lines}\n</conversation_claims>\n補充規則：${CLAIMED_ASCENT_RULES}`
}
