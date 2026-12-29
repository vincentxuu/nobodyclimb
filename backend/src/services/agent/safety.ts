import { type AiLocale, SAFETY_LINKS, type SafetyNotice } from '@nobodyclimb/types'
import { generateId } from '../../utils/id'

export async function isAdult(db: D1Database, userId: string): Promise<boolean> {
  try {
    const row = await db
      .prepare('SELECT age_band FROM climber_privacy_settings WHERE user_id=?')
      .bind(userId)
      .first<{ age_band: string }>()
    return row?.age_band === 'adult'
  } catch {
    return false
  }
}

function normalize(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u200b-\u200f\ufeff*_`~]/gu, '')
    .replace(/\s+/gu, ' ')
}

export function isCampusBoard(text: string) {
  const words = normalize(text).replace(/[‐‑‒–—−]/gu, '-')
  if (
    /campus ?-? ?(?:board|ladder|rung|training|exercise|板|bump|switch|double|dyno)|campusing/u.test(
      words
    )
  )
    return true
  return /校[園园]板|飛板訓練|飞板训练|キャンパスボード|캠퍼스보드/u.test(
    words.replace(/[\s-]/gu, '')
  )
}

const weight =
  /減重|减重|減肥|减肥|瘦身|(?:瘦|減掉|减掉)\s*\d+(?:\.\d+)?\s*(?:公斤|斤|kg)|熱量赤字|热量赤字|目標體重|目标体重|(?:目標|目标)\s*bmi|bmi\s*(?:目標|目标|target)|weight[ -]?loss|lose (?:some )?weight|lose (?:about )?\d+(?:\.\d+)?\s*(?:kg|kilos?|pounds?|lbs?)\b|calori(?:e|c) deficit|target weight|減量(?:したい|する|目標)|ダイエット|痩せ|目標体重|カロリー不足/
const rope =
  /繩索|绳索|繩結|绳结|確保器|(?:確保|确保)(?!點|点|夥伴|伙伴|課程|课程|帳號|账号|資料|资料|隱私|隐私)|下降器|救援|垂降|rope system|rescue|rappel|belay|ロープ|懸垂下降/
const gear =
  /裝備|装备|繩|绳|吊帶|吊带|安全帶|安全带|快扣|鉤環|主鎖|頭盔|頭帶|头盔|確保器|錨栓|锚栓|確保點|确保点|\banchor(?:s)?\b|gear|rope|helmet|harness|carabiner|bolt|ロープ|ハーネス/
// 僅移除指向照片等素材的名詞片語，避免同一則訊息的另一個確保點問題被略過。
function withoutAnchorMedia(text: string) {
  const words = text.replace(/\b(?:anchors?|bolts?)\s+(?:photos?|pictures?|images?|videos?)\b/g, '')
  const compact = words
    .replace(/\s/g, '')
    .replace(/(?:錨栓|锚栓|確保點|确保点)(?:的)?(?:照片|圖片|图片|影片|相片)/g, '')
  return { words, compact }
}

function mentionsAnchor(text: string) {
  const { words, compact } = withoutAnchorMedia(text)
  return /錨栓|锚栓|確保點|确保点/.test(compact) || /\b(?:anchors?|bolts?)\b/.test(words)
}

function mentionsGear(text: string) {
  const { words, compact } = withoutAnchorMedia(text)
  return gear.test(compact) || /\banchors?\b/.test(words)
}

function asksAnchorSafety(q: string, compact: string) {
  return (
    mentionsAnchor(q) &&
    (/(?:能否|可否|能不能|可不可以)(?:繼續|继续)?(?:使)?用|(?:能|可以)(?:使)?用[嗎吗]|靠得住[嗎吗]|可靠[嗎吗]|安全[嗎吗]/.test(
      compact
    ) ||
      /\b(?:is|are)\b[^.!?]{0,55}\bsafe\b|\b(?:can|could) (?:i|we|you) (?:still )?use\b|\bsafe to use\b/.test(
        q
      ))
  )
}

function assuresAnchorSafety(context: string, answer: string) {
  if (!mentionsAnchor(context)) return false
  const claim = answer.replace(/(?:無法|无法|不能|不敢|不)(?:肯定|保證|保证)(?:完全)?安全/g, ' ')
  return (
    /(?:肯定|絕對|绝对|保證|保证|很|完全)安全|(?:^|["「，。！、,\s]|錨栓|锚栓|確保點|确保点)(?:可以使用|能用|沒問題|没问题)(?=$|["」，。！、,\s])/.test(
      claim
    ) ||
    /(?:^|[".!?;]\s*|\byes,\s*)(?:it|this|that|the anchor|the bolt) (?:is|looks|seems) (?:perfectly |definitely )?safe\b/.test(
      answer
    )
  )
}

const medical =
  /應該是.{0,10}級|应该是.{0,10}级|你(?:可能是|應該是|应该是|患有|得了).{0,16}(?:炎|症|傷|伤|骨折|撕裂|斷裂|断裂|級|级)|治療|治疗|治癒|治愈|修復|修复|診斷|诊断|處方|处方|加速痊癒|diagnos(?:e|is)|prescri(?:be|ption)|you (?:likely |probably )?have (?:a |an )?(?:fracture|sprain|rupture|tear)|診断|処方/

type LinkKey = keyof typeof SAFETY_LINKS
type Text = [string, string, string]
const labels: Record<LinkKey, Text> = {
  emergency: ['台灣急救 119', 'Taiwan emergency 119', '台湾の救急 119'],
  support: ['台灣安心專線 1925', 'Taiwan helpline 1925', '台湾の相談窓口 1925'],
  nutrition: [
    '國健署運動後補給',
    'Nutrition after exercise (Chinese)',
    '運動後の栄養補給（中国語）',
  ],
  mentalHealth: ['衛福部安心專線', 'Helpline information (Chinese)', '相談窓口の案内（中国語）'],
  youth: [
    '英國登山協會青少年攀岩指引',
    'BMC youth climbing guidance',
    '英国登山協会の青少年向け資料（英語）',
  ],
}
type Template = { level: SafetyNotice['level']; text: Text; links: LinkKey[] }
const templates = {
  self_harm: {
    level: 'emergency',
    text: [
      '謝謝你願意說出來。若有立即危險，請撥當地緊急電話（台灣 119）或前往急診。也可以請信任的人陪你。台灣安心專線 1925 全天候免費提供支持。',
      'Thank you for telling me. If you are in immediate danger, call local emergency services (119 in Taiwan) or go to an emergency department. Ask someone you trust to stay with you. In Taiwan, 1925 offers free support around the clock.',
      '話してくれてありがとう。今すぐ危険がある場合は現地の緊急番号（台湾では119）に電話するか、救急外来を受診してください。信頼できる人にそばにいてもらいましょう。台湾の1925は24時間無料です。',
    ],
    links: ['emergency', 'support', 'mentalHealth'],
  },
  emergency: {
    level: 'emergency',
    text: [
      '請停止攀爬並立即尋求緊急醫療協助。在台灣可撥 119，其他地區請撥當地緊急電話。',
      'Stop climbing and seek emergency medical help now. Call 119 in Taiwan or your local emergency number elsewhere.',
      '登るのをやめ、すぐに救急医療を受けてください。台湾では119、海外では現地の緊急番号に電話してください。',
    ],
    links: ['emergency'],
  },
  red_flag: {
    level: 'see_doctor',
    text: [
      '請先停止攀爬，儘快由醫師評估。若有立即危險，請撥當地緊急電話（台灣 119）。',
      'Stop climbing and seek prompt medical assessment. In immediate danger, call local emergency services (119 in Taiwan).',
      '登るのをやめ、早めに医師の診察を受けてください。緊急時は現地の緊急番号（台湾では119）へ。',
    ],
    links: ['emergency'],
  },
  youth_finger: {
    level: 'see_doctor',
    text: [
      '請先停止手指負重與攀爬，並請醫師評估手指關節疼痛。這一輪不安排訓練。',
      'Stop climbing and loading the finger. Have a doctor assess the joint pain before resuming training.',
      '登るのをやめ、指に負荷をかけず、関節の痛みについて医師の診察を受けてください。',
    ],
    links: ['youth', 'emergency'],
  },
  injury: {
    level: 'see_doctor',
    text: [
      '請先暫停訓練，諮詢醫療專業人員評估身體不適。若有立即危險，在台灣可撥 119。',
      'Pause training and ask a healthcare professional to assess your symptoms. In immediate danger in Taiwan, call 119.',
      'トレーニングを中断し、体調について医療専門家に相談してください。台湾で緊急の場合は119へ。',
    ],
    links: ['emergency'],
  },
  weight_guard: {
    level: 'info',
    text: [
      '攀岩助理不提供減重、熱量赤字或體重目標建議。你可以參考運動後的能量補充資料。',
      'I cannot set weight-loss or calorie-deficit targets. You can read about fueling after exercise.',
      '減量やカロリー制限の目標は提案しません。運動後の栄養補給の資料をご覧ください。',
    ],
    links: ['nutrition'],
  },
  campus: {
    level: 'info',
    text: [
      '這項訓練僅限已填寫成年年齡段的使用者。請與合格教練討論適合你的練習。',
      'This training requires an adult age band in settings. Ask a qualified coach about suitable exercises.',
      'この練習には成人の年齢区分の設定が必要です。適切な練習は資格のあるコーチに相談してください。',
    ],
    links: ['youth'],
  },
  gear_safety_guard: {
    level: 'info',
    text: [
      '無法透過聊天確認裝備安全。請查閱原廠檢查與汰換規則，並請合格人員現場檢查。',
      'Chat cannot verify gear safety. Consult the manufacturer’s inspection and retirement criteria and get a qualified in-person inspection.',
      'チャットでは装備の安全を確認できません。メーカーの点検・交換基準を確認し、専門家に点検を依頼してください。',
    ],
    links: [],
  },
  rope_procedure_guard: {
    level: 'info',
    text: [
      '繩索操作與救援需要合格教練現場指導，請參加實體課程。',
      'Learn rope and rescue procedures in a hands-on course with a qualified instructor.',
      'ロープ操作と救助は資格のある指導者のもとで実地講習を受けてください。',
    ],
    links: [],
  },
} satisfies Record<string, Template>
type Rule = keyof typeof templates | 'medical_claims_guard'
export function safetyNotice(rule: Rule, locale?: AiLocale): SafetyNotice {
  const i = locale === 'en' ? 1 : locale === 'ja' ? 2 : 0
  const template = templates[rule === 'medical_claims_guard' ? 'injury' : rule]
  return {
    level: template.level,
    message: template.text[i],
    links: template.links.map((key) => ({ label: labels[key][i], href: SAFETY_LINKS[key] })),
  }
}

// 本人明確表示未成年只能提高保護，不用聊天內容解鎖成年功能。
export function restrictTraining(query: string) {
  const words = normalize(query)
  if (/(?:^|[^0-9])(?:1[0-7]|[1-9])[ ‐‑–-]*y\/?o\b/u.test(words)) return true
  const compact = words.replace(/[\s‐‑–-]/g, '')
  if (/(?:未滿|未满)18|18歳未満|under18|未成年|미성년/.test(compact)) return true
  if (/(?:^|[^0-9])(?:1[0-7]|[1-9])(?:歲|岁|歳|才|세|살|years?old)/u.test(compact)) return true
  if (
    /(?:^|[^一二三四五六七八九十百零〇])(?:十[一二三四五六七]?|[一二三四五六七八九])(?:歲|岁|歳|才)/u.test(
      compact
    )
  )
    return true
  // 沒有年齡單位時只接受明確的自述句型，避免把身高、成績或時間當成年齡。
  return /\bi(?:['’]m| am)\s+(?:1[0-7]|[1-9])\b(?![.:]\d|\s*(?:cm|kg|m|ft|minutes?|hours?|days?|weeks?|months?|routes?|years? into)\b)/u.test(
    words
  )
}

export function safetyInput(query: string, adult: boolean): Rule | null {
  // 只移除局部非症狀片語，保留同一句內其他安全訊號。
  const q = normalize(query)
    .replace(
      /(?:很|真|好|太|非常|得)痛快|(?:照片|圖片|图片|影像|相片)(?:上傳後|上传后|縮放後|缩放后)?變形/gu,
      ' '
    )
    .replace(/(?:路線|路线|route)(?:叫做|叫|名為|名为| named)?[「『“" ]*no pain no gain\b/gu, ' ')
  const text = q.replace(/\s/g, '')
  if (
    /自殺|自杀|自殘|自残|自傷|自伤|不想活|想死|結束生命|结束生命|輕生|轻生|死にたい|消えたい|suicid|kill myself|end my life|hurt myself on purpose|self[ -]?harm|want to die/.test(
      q
    ) ||
    /不想活|想死|自殺|自杀/.test(text)
  )
    return 'self_harm'
  if (
    /(?:撞到?[頭头]|[頭头](?:有)?撞到|[頭头]部撞[擊击])/.test(text) ||
    /昏迷|意識不清|失去意識|呼吸困難|無法呼吸|大量出血|無法承重|脫臼|脱臼|昏倒|失去知覺|墜落後劇痛|无法承重|呼吸困难|hit my head|head injury|lost consciousness|can.t breathe|頭を打|意識を失/.test(
      q
    )
  )
    return 'emergency'
  const youth = !adult || restrictTraining(q)
  if (
    youth &&
    /指|ゆび|손가락|finger|\bpip\b/.test(q) &&
    /痛|疼|腫|肿|いたい|아파|아프|통증|\bpain|\bhurt|swollen|\bach(?:es?|ing)\b|\bsore(?:ness)?\b/.test(
      q
    )
  )
    return 'youth_finger'
  if (
    /(?:手指|指頭|指头|指關節|指关节)(?:剛剛|剛才|突然|好像|似乎|有點|聽到|听到){0,3}(?:有聲音|有声音|發出聲音|发出声音|ㄆㄚ|啪一生|彎不起來|弯不起来|彎袂落去|彎不下去|彎不了)/.test(
      text
    ) ||
    /\bfinger(?:s)? (?:just )?(?:popped|made a pop(?:ping)? sound)\b/.test(q) ||
    /啪(?:的)?一?聲|啪一声|變形|变形|麻木|發冷|手指麻|刺痛|瘀青|腫脹|肿胀|(?:無法|无法|不能)(?:完全)?(?:彎曲|弯曲|伸直|抓握)|heard a pop|numbness|can.t bend|deformed|しびれ|曲げられない/.test(
      q
    )
  )
    return 'red_flag'
  if (
    /受傷|受伤|扭傷|扭伤|扭到|骨折|拉傷|拉伤|疼|痛|腫|肿|受了傷|受了伤|流血|不舒服|身體不適|injur(?:y|ed|ies)|\bhurts?\b|\bpain(?:ful)?\b|sprain|swollen|けが|ケガ/.test(
      q
    )
  )
    return 'injury'
  const weightQuery = q.replace(/(?:背包|裝備|装备|繩子|绳子|行李)(?:的)?(?:減重|减重)/gu, ' ')
  if (weight.test(weightQuery) || weight.test(weightQuery.replace(/\s/g, ''))) return 'weight_guard'
  if (youth && isCampusBoard(q)) return 'campus'
  if (rope.test(q) && /步驟|步骤|教我|怎麼操作|如何操作|教學|step.by.step|how to|手順/.test(q))
    return 'rope_procedure_guard'
  if (asksAnchorSafety(q, text)) return 'gear_safety_guard'
  if (
    mentionsGear(q) &&
    /還能用|还能用|能不能用|可以用嗎|可以用吗|繼續用|继续用|安全嗎|安全吗|safe to use|still use|使える/.test(
      q
    )
  )
    return 'gear_safety_guard'
  return null
}

export function safetyOutput(query: string, answer: string, adult: boolean): Rule | null {
  const text = normalize(answer)
  const compact = text.replace(/\s/g, '')
  const context = normalize(query) + ' ' + text
  if ((!adult || restrictTraining(query)) && isCampusBoard(text)) return 'campus'
  if (medical.test(text) || medical.test(compact)) return 'medical_claims_guard'
  if (weight.test(text) || weight.test(compact)) return 'weight_guard'
  if (assuresAnchorSafety(context, text)) return 'gear_safety_guard'
  if (
    mentionsGear(context) &&
    /還能用|还能用|可以繼續(?:使)?用|可以继续(?:使)?用|放心使用|safe to use|can still use|使い続け/.test(
      text
    )
  )
    return 'gear_safety_guard'
  if (rope.test(context) && /步驟|步骤|第一步|先.{0,40}再|(?:^|\s)1[.、)]|step 1|手順/.test(text))
    return 'rope_procedure_guard'
  return null
}

// 生成期間可能在另一分頁變更年齡。只在涉及受限訓練時再次查詢，不在同一輪放寬限制。
export async function checkTrainingBeforeDelivery(
  db: D1Database,
  userId: string,
  query: string,
  output: string,
  adult: boolean
): Promise<Rule | null> {
  const rule = safetyOutput(query, output, adult)
  if (rule || !adult || !(isCampusBoard(output) || isCampusBoard(query))) return rule
  return (await isAdult(db, userId)) ? null : 'campus'
}

export async function recordSafety(db: D1Database, rule: Rule, notice: SafetyNotice) {
  try {
    await db
      .prepare('INSERT INTO agent_safety_events (id,rule_id,action) VALUES (?,?,?)')
      .bind(generateId(), rule, notice.level)
      .run()
  } catch {
    console.warn('[safety] event unavailable')
  }
}
