/**
 * 未知地點防護（model-independent）
 *
 * 問題：問到資料庫沒有的地點（阿里山、太魯閣、台北101）時，parse-query 常因信心 < 門檻
 * 或 LLM 直接選 general_knowledge 而走 GK 路徑，模型便憑空編出路線名稱、難度與數量。
 *
 * 做法：用 regex 從問題抽出「特定地點」候選，再和 D1 預載的岩場 / 區域 / 地區名稱比對；
 * 候選不在已知清單 → 視為未知地點，由 parseQuery 改走 search_crags，讓 RAG 回答
 * 「目前資料中找不到」而不是 GK 自由發揮。一般知識問題（什麼是 redpoint、新手裝備）
 * 抽不到地點候選，不受影響。
 */

/** 候選字元：中文、英數；遇到標點、空白或功能字即斷開 */
const CANDIDATE = '[^\\s，。？?！!、,.：:；;「」『』()（）有的哪些什麼和與跟或是在]{2,10}'

/** 「X攀岩場 / X岩場 / X岩館」 */
const PLACE_SUFFIX_PATTERN = new RegExp(`(${CANDIDATE}?)(?:攀岩場|岩場|岩館)`, 'g')

/** 句首「X有 / X的 ... 路線 / 5.xx / Vx」 */
const SUBJECT_ROUTE_PATTERN = new RegExp(
  `^(${CANDIDATE})(?:有|的)[^？?。]{0,16}?(?:路線|5\\.\\d|[Vv]\\d)`
)

/** 句首口語贅詞，抽候選前先剝掉 */
const LEADING_FILLER = /^(請問一下|請問|想問一下|想問|問一下|好奇|那麼|所以|那)\s*/

/** 泛稱 / 非地名詞：候選包含任一個即不視為特定地點 */
const GENERIC_TOKENS = [
  '攀岩',
  '室內',
  '戶外',
  '天然',
  '人工',
  '自然',
  '抱石',
  '運攀',
  '傳攀',
  '運動攀',
  '傳統攀',
  '新手',
  '初學',
  '入門',
  '進階',
  '國外',
  '海外',
  '國內',
  '台灣',
  '臺灣',
  '北部',
  '中部',
  '南部',
  '東部',
  '離島',
  '附近',
  '熱門',
  '知名',
  '著名',
  '有名',
  '推薦',
  '其他',
  '這個',
  '那個',
  '哪個',
  '這裡',
  '那裡',
  '這邊',
  '大型',
  '小型',
  '適合',
  '不同',
  '所有',
  '全部',
  '每個',
  '各岩場',
  '各個',
  '各地',
  '每座',
  '每一個',
  '一般',
  '常見',
  '好的',
  '最好',
  '最難',
  '最多',
  '路線',
  '難度',
  '等級',
  '裝備',
  '女生',
  '男生',
  '小朋友',
  '小孩',
  '兒童',
  '我們',
  '自己',
  '朋友',
  '老手',
  '高手',
]

function isGeneric(candidate: string): boolean {
  return GENERIC_TOKENS.some((t) => candidate.includes(t))
}

function isKnown(candidate: string, knownNames: string[]): boolean {
  return knownNames.some((name) => {
    if (!name) return false
    // 已知名稱可能帶「岩場」後綴（如「龍洞岩場」）
    const bare = name.replace(/(攀岩場|岩場|岩館)$/, '')
    if (!bare) return false
    return candidate.includes(bare) || bare.includes(candidate)
  })
}

/**
 * 偵測問題是否指名一個「不在資料庫」的特定地點。
 * @returns 未知地點名稱；沒有特定地點、或地點已知時回傳 null
 */
export function detectUnknownPlace(query: string, knownNames: string[]): string | null {
  const trimmed = query.trim().replace(LEADING_FILLER, '')
  const candidates: string[] = []

  for (const m of trimmed.matchAll(PLACE_SUFFIX_PATTERN)) {
    if (m[1]) candidates.push(m[1])
  }
  const subject = trimmed.match(SUBJECT_ROUTE_PATTERN)
  if (subject?.[1]) candidates.push(subject[1])

  for (const raw of candidates) {
    const candidate = raw.replace(LEADING_FILLER, '').trim()
    if (candidate.length < 2) continue
    if (isGeneric(candidate)) continue
    if (isKnown(candidate, knownNames)) continue
    return candidate
  }
  return null
}
