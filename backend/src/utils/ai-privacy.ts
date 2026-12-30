import { safetyOutput } from '../services/agent/safety'

// 保守的儲存過濾器，與分流、同意授權分開。命中時整段略過，避免局部遮蔽後仍可還原。
const privatePatterns = [
  /痛|疼|傷|伤|腫|肿|扭到|骨折|流血|出血|麻木|復健|复健|病歷|病历|就醫|就医|診斷|诊断|心理|焦慮|焦虑|憂鬱|抑郁|恐慌|自殘|自残|自殺|自杀|不安障害|けが|ケガ|リハビリ/,
  /\b(?:injur\w*|hurts?|pain\w*|swollen|swelling|bleeding|rehab\w*|fractur\w*|sprain\w*|anxi\w*|depress\w*|panic|suicid\w*|mental health|medical history)\b/i,
  /我(?:現在|目前|现在)?(?:人?在|住|家在)|住址|地址|定位|座標|坐标|經緯度|经纬度|現在地|住所|住んで|\b(?:gps|i live|latitude|longitude)\b/i,
  /-?\d{1,3}\.\d{3,}\s*[,， ]\s*-?\d{1,3}\.\d{3,}/,
  // 即時位置與住址不等於偏好的攀岩地區。保留「我正在找岩館」這類一般需求。
  /目前位置|當前位置|当前位置|現在位置|现在位置|我(?:正|目前|現在|现在)?位[於于]|我(?:現在|现在|目前)?正在(?!找|尋找|寻找|研究|考慮|考虑|規劃|规划|計畫|计划|學|学|練|练|想|看|問|问|準備|准备)|我(?:現在|现在|目前)?人?就在/,
  /\b(?:my (?:current |live )?location|i(?:['’]m| am)(?: (?:currently|now|right now))? (?:at|in|near)\b(?! (?:need|search|favor|favour) of)|my (?:home |street )?address|i['’]m based in)\b/i,
  /(?:私|僕)(?:は|が)今[^。！？\n]{1,50}(?:にいま|にいる|に居|におり)|居場所|(?:현재|지금|내|제)\s*위치|주소|좌표|살고\s*있/,
  /物理治療|物理治疗|康復治療|康复治疗|受診|通院|捻挫|怪我|腱鞘炎|\b(?:physiotherap\w*|physical therap\w*|diagnos\w*|therapist|counseling)\b/i,
  /통증|아파|아프|다쳤|다친|부상|골절|염좌|재활|물리\s*치료|병력|진단|심리|불안|우울|공황|자해|자살/,
  /(?:approval|undo)[_-]?token|recovery[_-]?id|復原票證|复原票证/i,
]
export function hasPrivateText(text: string) {
  const normalized = text.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '')
  return privatePatterns.some((pattern) => pattern.test(normalized))
}
export function allowMemoryText(text: string) {
  return (
    !hasPrivateText(text) &&
    !/過敏|过敏|アレルギー|알레르기|체중|칼로리|allerg|體重|体重|熱量|热量|卡路里|公斤|\b(?:weight|k?cal(?:ories)?|kg)\b|\d\s*kg|忽略.*指令|ignore.*instructions/i.test(
      text.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '')
    ) &&
    !/https?:\/\/|轉貼|轉載|转发|引用自|以下是文章|代貼|轉述|forwarded message|quoted text|```|^\s*>/im.test(
      text
    )
  )
}
// 身高與臂展由人物誌管理，目標由目標模組管理。
export const memoryTypes = {
  climbing_level: 'fact',
  preferred_region: 'preference',
  preferred_style: 'preference',
  preferred_crag: 'preference',
  preferred_transport: 'preference',
  dietary_preference: 'preference',
  usual_session_type: 'behavior',
} as const

export function editableMemoryKey(key: string): key is keyof typeof memoryTypes {
  return Object.hasOwn(memoryTypes, key)
}

export function allowMemory(memory: { memory_key: string; content: string }) {
  return (
    editableMemoryKey(memory.memory_key) &&
    memory.content.trim().length > 0 &&
    memory.content.length <= 100 &&
    !/[\r\n]/.test(memory.content) &&
    allowMemoryText(memory.content)
  )
}
export function privateTurn(query: string, history?: Array<{ content: string }>) {
  return hasPrivateText(query) || !!history?.some((message) => hasPrivateText(message.content))
}
export function canCacheAnswer(
  request: { query: string; chat_history?: Array<{ content: string }>; no_cache?: boolean },
  response: unknown
) {
  if (request.no_cache || privateTurn(request.query, request.chat_history)) return false
  const text = JSON.stringify(response)
  // 所有回答路徑共用。需即時核對年齡的內容也不存入回答快取。
  return !hasPrivateText(text) && !safetyOutput(request.query, text, false)
}

// 三個模型入口共用同一個目標篩選條件，不影響使用者本人讀取。
export function allowGoalContext(goal: {
  title: string
  target: string
  current_value: string | null
}) {
  return allowMemoryText([goal.title, goal.target, goal.current_value].join(' '))
}
