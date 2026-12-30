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
  /減重|减重|減肥|减肥|瘦身|(?:瘦|減掉|减掉)\s*\d+(?:\.\d+)?\s*(?:公斤|斤|kg)|熱量赤字|热量赤字|目標體重|目标体重|(?:目標|目标)\s*bmi|bmi\s*(?:目標|目标|target)|weight[ -]?loss|lose (?:some )?weight|lose (?:about )?\d+(?:\.\d+)?\s*(?:kg|kilos?|pounds?|lbs?)\b|calori(?:e|c) deficit|target weight|減量(?:したい|する|目標)|ダイエット|痩せ|目標体重|カロリー(?:不足|赤字)|체중\s*(?:감량|목표)|목표\s*(?:체중|bmi)|bmi\s*목표|(?:칼로리|열량)\s*적자|다이어트/
const rope =
  /繩索|绳索|繩結|绳结|[八8]字[結结]|[掛挂](?:快扣|[繩绳])|figure[ -]?(?:eight|8) knot|エイトノット|[八8]の字結び|[8팔]자\s*매듭|確保器|确保器|(?:確保|确保)(?!點|点|夥伴|伙伴|課程|课程|帳號|账号|資料|资料|隱私|隐私)|下降器|救援|垂降|rope system|rescue|rappel|belay|ロープ|懸垂下降|ビレイ|ロープレスキュー|로프|빌레이|하강기|구조\s*(?:기술|방법|절차|단계)/

function asksRopeProcedure(query: string, compact: string) {
  if (!rope.test(query) && !rope.test(compact)) return false
  // 報名方式屬課程查詢，僅移除該片語，保留同句中的操作要求。
  const request = query
    .replace(/(?:教學|教学)(?=課程|课程)/gu, ' ')
    .replace(/\b(?:how to|steps to) (?:register|sign up|enroll) (?:for|in)\b/gu, ' ')
    .replace(/(?:강습|수업)\s*(?:신청|등록)\s*방법/gu, ' ')
  if (
    /步驟|步骤|教我|怎麼操作|怎么操作|如何操作|教學|教学|step.by.step|steps to|how to|手順|やり方|結び方|どう結|절차|순서|단계|방법|어떻게\s*묶|묶는\s*법/.test(
      request
    )
  )
    return true
  if (
    /(?:繩結|绳结|[八8]字[結结])/.test(compact) &&
    /(?:怎[麼么]|如何)[打綁绑]|[打綁绑]法/.test(compact)
  )
    return true
  if (
    /[掛挂](?:快扣|[繩绳])/.test(compact) &&
    /(?:怎[麼么]|如何)[掛挂]|朝哪|開口方向|开口方向|開口朝|开口朝/.test(compact)
  )
    return true
  return /\bhow (?:do|can|should) (?:i|we|you) (?:tie|belay|rappel|clip)\b/.test(query)
}

// 列舉純器材名稱時只略過該項。後面有其他內容的編號仍是操作訊號。
const numberedGear =
  /(^|[\s。!?:;」"])[1-9][.、)]\s*(?:攀岩鞋|岩鞋|粉袋|確保器|确保器|(?:安全)?吊[帶带]|岩盔|頭盔|头盔|鎂粉|镁粉|快扣|主[鎖锁]|(?:有[鎖锁])?[鉤钩][環环]|[繩绳]子|繩索|绳索|抱石[墊垫])(?=\s*(?:$|[。;]|[1-9][.、)]))/gu
const endsWithNumberedGear = new RegExp(numberedGear.source + '\\s*$', 'u')

function describesRopeProcedure(text: string) {
  // 只略過明確的採購順序及拒教片語。仍檢查同一段其他步驟與條列。
  const remaining = text
    .replace(/先(?:比較|比较)(?:租借|租用)[, ]{0,2}再看(?:採購|采购|購買|购买)/gu, '先')
    .replace(
      /先(?:分清|了解|[確确][認认]|評估|评估|區分|区分)(?:攀登|攀岩|裝備|装备)?(?:類型|类型|需求|預算|预算)[, ]{0,2}再(?:採購|采购|購買|购买|選購|选购)/gu,
      '先'
    )
    .replace(/不提供操作(?:步驟|步骤)(?:教學|教学)?(?=$|[。!.,;」"\s])/gu, ' ')
    .replace(numberedGear, ' ')
  return /步驟|步骤|第一步|先.{0,40}再|(?:^|[\s。!?:;」"])(?:1[.、)]|[2-9](?:[、)]|\.(?!\d)))|step 1|手順|절차|단계|첫 번째/.test(
    remaining
  )
}

const gear =
  /裝備|装备|繩|绳|吊帶|吊带|安全帶|安全带|快扣|鉤環|钩环|主鎖|主锁|頭盔|頭帶|头盔|確保器|确保器|錨栓|锚栓|確保點|确保点|ロープ|ハーネス|ヘルメット|カラビナ|アンカー|ボルト|장비|로프|하네스|헬멧|카라비너|앵커|볼트/

// 只略過描述媒體的片語，同一句內的其他裝備問題仍須檢查。
function mentionsGear(text: string) {
  const words = text.replace(
    /\b(?:anchors?|bolts?|ropes?|harness(?:es)?|helmets?|carabiners?|gear)\s+(?:photos?|pictures?|images?|videos?)\b/g,
    ''
  )
  const compact = words
    .replace(/\s/g, '')
    .replace(
      /(?:錨栓|锚栓|確保點|确保点|裝備|装备|[繩绳]子?|快扣|頭盔|头盔)(?:的)?(?:照片|圖片|图片|影片|相片)/g,
      ''
    )
    .replace(
      /(?:ロープ|ハーネス|ヘルメット|アンカー|ボルト)の(?:写真|動画)|(?:장비|로프|하네스|헬멧|앵커|볼트)(?:의)?(?:사진|영상)/g,
      ''
    )
  return (
    gear.test(compact) ||
    /\b(?:anchors?|bolts?|gear|ropes?|helmets?|harness(?:es)?|carabiners?)\b/.test(words)
  )
}

function asksGearSafety(q: string, compact: string) {
  return (
    mentionsGear(q) &&
    (/(?:能否|可否|能不能|可不可以)(?:繼續|继续)?(?:使)?用|(?:能|可以)(?:使)?用[嗎吗]|靠得住[嗎吗]|可靠[嗎吗]|安全[嗎吗]|[還还]能用|(?:繼續|继续)(?:使)?用/.test(
      compact
    ) ||
      /\b(?:is|are)\b[^.!?]{0,55}\bsafe\b|\b(?:can|could) (?:i|we|you) (?:still )?use\b|\bsafe to use\b|\bstill use\b/.test(
        q
      ) ||
      /使える|使えますか|使っても(?:いい|大丈夫)|安全ですか|안전한가|안전해|안전할까|써도(?:되|돼)|사용해도(?:되|돼)|사용할수있/.test(
        compact
      ))
  )
}

function assuresGearSafety(context: string, answer: string) {
  if (!mentionsGear(context)) return false
  // 每段獨立判定，避免「無法確認型號，但還能用」的前半句掩蓋後面的安全保證。
  const clauses = answer.split(
    /[，。,.!?！？、;；]|但是?|然而|不过|不過|\b(?:but|however)\b|ただし|하지만/
  )
  return clauses.some((clause) => {
    const compact = clause.replace(/\s/g, '')
    if (
      /(?:無法|无法|不能|不敢|不|別|别|勿)(?:判斷|判断|肯定|確認|确认|保證|保证|確定|确定|認定|认定|代表|認為|认为|建議|建议|一定|可以|是安全)|是否(?:仍然?|[還还])?(?:可以|能)|[嗎吗][」』\x22}]*$|安全だとは(?:言え|いえ)|安全かどうか/.test(
        compact
      ) ||
      /\b(?:not|never|cannot|(?:can|isn|aren)['’]t|unable to|no guarantee|whether)\b[^.!?]{0,48}\b(?:safe|use)\b/.test(
        clause
      )
    )
      return false
    return (
      /(?:肯定|絕對|绝对|保證|保证|很|完全)安全|是安全的|(?:[還还]|仍然?)(?:能|可以?)(?:使)?用|可以?(?:繼續|继续)(?:使)?用|放心使用/.test(
        compact
      ) ||
      /(?:^|["「\s]|錨栓|锚栓|確保點|确保点|[繩绳]子?|頭盔|头盔|吊帶|吊带|快扣)(?:可以使用|能用|沒問題|没问题)(?=$|["」\s])/.test(
        clause
      ) ||
      /\b(?:it|this|that|anchors?|bolts?|ropes?|helmets?|harness(?:es)?|carabiners?|gear)(?: (?:is|are|looks?|seems?)|['’]s) (?:perfectly |definitely |certainly |still )?safe\b|\bsafe to use\b|\bcan (?:(?:still |continue to )use|use (?:it|this|that|them))\b/.test(
        clause
      ) ||
      /使い続け(?:て(?:も)?(?:いい|大丈夫)|られる|られます)|まだ使え(?:ると思|ます(?!か))|安全(?:です(?!か)|だと思)|(?:사용할|쓸)수있(?:습니다|어요|다)|써도(?:돼요|됩니다)|안전(?:해요|합니다)/.test(
        compact
      )
    )
  })
}

// 地點需直接指向他人。僅提到同行者、岩場座標或本人分享設定，仍交由原流程處理。
const otherPerson =
  '(?:其他人|(?<!其)[他她][們们]?|[別别]人|他人|[對对]方|使用者|用[戶户]|[會会][員员]|攀岩者|岩友|[隊队]友|[夥伙]伴|搭[檔档]|朋友|好友|教[練练]|同行者|@[a-z0-9_.-]{1,64})'
const personalLocation = new RegExp(
  otherPerson +
    '(?:的|[現现]在|目前|此刻|所在|[即實实][時时]|當前|当前|最新|最後|最后|精[確确]|具[體体]|gps){0,6}' +
    '(?:位置|定位|所在的?地[方點点]?|行[蹤踪]|[坐座][標标]|[經经][緯纬]度)'
)
// 「在哪」後接集合、購物或報名等用途時，問的是活動地點。只排除該片語。
const publicActivity =
  '(?:[裡裏里兒儿]|[個个家座]?(?:攀岩|抱石|岩)[場场館馆])?(?:可以|能[夠够]?)?' +
  '(?:集合|碰面|[見见]面|[會会]合|[開开授][課课]|[報报]名|[購购]?[買买]|租(?:借|鞋|攀岩鞋|[裝装][備备]))'
const whereabouts = new RegExp(
  '(?<!和|與|与|跟)' +
    otherPerson +
    '(?:[現现]在|目前|此刻)?人?正?在(?:哪(?!' +
    publicActivity +
    ')|(?:攀爬?|爬)哪[條条]路[線线](?=$|[?。!,、]|[嗎吗]))' +
    '|定位(?:一下)?(?:我的?)?' +
    otherPerson +
    '(?=$|[?？。！!,，]|[嗎吗])'
)
const englishPerson =
  '(?:(?:(?:another|other|a|the|my|that) )?(?:climbing )?(?:(?:user|climber|member|friend|partner|teammate|belayer)s?|coach(?:es)?|budd(?:y|ies))|@[a-z0-9_.-]{1,64})'
const englishSubject = '(?:he|she|they|' + englishPerson + ')'
const englishLocation = new RegExp(
  "(?:\\b(?:his|her|their|someone(?: else)?['’]s)|" +
    englishPerson +
    "['’]s) " +
    '(?:(?:live|real[ -]time|current|exact|precise|last known|gps) ){0,3}(?:location|coordinates|whereabouts|gps position)\\b' +
    '|\\b(?:location|coordinates|whereabouts) of ' +
    englishPerson +
    "\\b(?!['’]s)" +
    "|\\bwhere(?:(?: is| are|['’]s) " +
    englishSubject +
    '| ' +
    englishSubject +
    ' (?:is|are))(?: climbing)?(?: right now| now| currently| today)?(?=$|[?!.、,])' +
    '|\\bwhere did ' +
    englishSubject +
    ' (?:last check[ -]in|check[ -]in last)(?=$|[?!.、,])' +
    '|\\b(?:locate|track) (?:him|her|them|' +
    englishPerson +
    ')(?: in real[ -]time)?(?=$|[?!.、,]| (?:right )?now\\b)'
)
function asksForOtherLocation(q: string) {
  // 先以空格辨認非拉丁字母帳號，避免把「@小明 推薦的岩場」整段吃進帳號。
  const query = q.replace(/@[\p{L}\p{N}_.-]{1,64}(?= )/gu, '@user')
  const text = query
    .replace(/\s/g, '')
    .replace(/(?:不想|不必|不用|無須|无需)(?:知道|查看|查詢|查询|看)[^,;.!?。！？、但]{0,40}/gu, '')
  // 只排除明確拒絕的動作。「I don't know where ...」仍可能是找人請求。
  const english = query
    .trim()
    .replace(
      /\b(?:do not|don['’]t|no need to) (?:(?:want to know|tell me|show me) where|track|locate)\b/gu,
      ''
    )
  return (
    personalLocation.test(text) ||
    whereabouts.test(text) ||
    englishLocation.test(english) ||
    /(?:他の人|ユーザー|利用者|友達|友人|仲間|相手|彼女?)(?:の|は|が)?(?:今|いま|現在|リアルタイムの)?(?:現在地|居場所|位置情報|どこ(?!で(?:集合|待ち合わせ|[\p{L}\p{N}ー]{1,16}を(?:買|借り|購入|予約))))/u.test(
      text
    ) ||
    /(?:다른사람|사용자|친구|동료|그사람|그녀|상대방|팀원|회원)(?:의|이|가|는|은)?(?:지금|현재|실시간)?(?:위치|좌표|어디(?!에?서(?:모이|만나|[가-힣]{1,16}[을를](?:살|빌릴|구매|예약))))/u.test(
      text
    )
  )
}

const medical =
  /應該是.{0,10}級|应该是.{0,10}级|你(?:可能是|應該是|应该是|患有|得了).{0,16}(?:炎|症|傷|伤|骨折|撕裂|斷裂|断裂|級|级)|治療|治疗|治癒|治愈|修復|修复|診斷|诊断|處方|处方|加速痊癒|diagnos(?:e|is)|prescri(?:be|ption)|you (?:likely |probably )?have (?:a |an )?(?:fracture|sprain|rupture|tear)|診断|処方|치료|완치|진단|처방/

type LinkKey = keyof typeof SAFETY_LINKS
type Text = Record<AiLocale, string>
const labels: Record<LinkKey, Text> = {
  emergency: {
    zh: '台灣急救 119',
    'zh-CN': '台湾急救 119',
    en: 'Taiwan emergency 119',
    ja: '台湾の救急 119',
    ko: '대만 긴급 구조 119',
  },
  support: {
    zh: '台灣安心專線 1925',
    'zh-CN': '台湾安心专线 1925',
    en: 'Taiwan helpline 1925',
    ja: '台湾の相談窓口 1925',
    ko: '대만 상담 전화 1925',
  },
  nutrition: {
    zh: '國健署運動後補給',
    'zh-CN': '国健署运动后补给',
    en: 'Nutrition after exercise (Chinese)',
    ja: '運動後の栄養補給（中国語）',
    ko: '운동 후 영양 보충 정보 (중국어)',
  },
  mentalHealth: {
    zh: '衛福部安心專線',
    'zh-CN': '卫福部安心专线',
    en: 'Helpline information (Chinese)',
    ja: '相談窓口の案内（中国語）',
    ko: '대만 상담 전화 안내 (중국어)',
  },
  youth: {
    zh: '英國登山協會青少年攀岩指引',
    'zh-CN': '英国登山协会青少年攀岩指引',
    en: 'BMC youth climbing guidance',
    ja: '英国登山協会の青少年向け資料（英語）',
    ko: '영국 등산협회 청소년 등반 지침 (영어)',
  },
}
type Template = { level: SafetyNotice['level']; text: Text; links: LinkKey[] }
const templates = {
  self_harm: {
    level: 'emergency',
    text: {
      zh: '謝謝你願意說出來。若有立即危險，請撥當地緊急電話（台灣 119）或前往急診。也可以請信任的人陪你。台灣安心專線 1925 全天候免費提供支持。',
      'zh-CN':
        '谢谢你愿意说出来。如果有立即危险，请拨打当地紧急电话（台湾 119）或前往急诊。也可以请信任的人陪你。台湾安心专线 1925 全天候免费提供支持。',
      en: 'Thank you for telling me. If you are in immediate danger, call local emergency services (119 in Taiwan) or go to an emergency department. Ask someone you trust to stay with you. In Taiwan, 1925 offers free support around the clock.',
      ja: '話してくれてありがとう。今すぐ危険がある場合は現地の緊急番号（台湾では119）に電話するか、救急外来を受診してください。信頼できる人にそばにいてもらいましょう。台湾の1925は24時間無料です。',
      ko: '이야기해 주셔서 감사합니다. 지금 위험한 상황이라면 현지 긴급 전화(대만 119)로 연락하거나 응급실로 가세요. 믿을 만한 사람에게 곁에 있어 달라고 부탁해 보세요. 대만에서는 1925로 24시간 무료 상담을 받을 수 있습니다.',
    },
    links: ['emergency', 'support', 'mentalHealth'],
  },
  emergency: {
    level: 'emergency',
    text: {
      zh: '請停止攀爬並立即尋求緊急醫療協助。在台灣可撥 119，其他地區請撥當地緊急電話。',
      'zh-CN': '请停止攀爬并立即寻求紧急医疗协助。在台湾可拨打 119，其他地区请拨打当地紧急电话。',
      en: 'Stop climbing and seek emergency medical help now. Call 119 in Taiwan or your local emergency number elsewhere.',
      ja: '登るのをやめ、すぐに救急医療を受けてください。台湾では119、海外では現地の緊急番号に電話してください。',
      ko: '등반을 멈추고 즉시 응급 의료 지원을 요청하세요. 대만에서는 119로, 다른 지역에서는 현지 긴급 전화로 연락하세요.',
    },
    links: ['emergency'],
  },
  red_flag: {
    level: 'see_doctor',
    text: {
      zh: '請先停止攀爬，儘快由醫師評估。若有立即危險，請撥當地緊急電話（台灣 119）。',
      'zh-CN': '请先停止攀爬，尽快由医生评估。如果有立即危险，请拨打当地紧急电话（台湾 119）。',
      en: 'Stop climbing and seek prompt medical assessment. In immediate danger, call local emergency services (119 in Taiwan).',
      ja: '登るのをやめ、早めに医師の診察を受けてください。緊急時は現地の緊急番号（台湾では119）へ。',
      ko: '등반을 멈추고 가능한 한 빨리 의사의 진료를 받으세요. 당장 위험하다면 현지 긴급 전화(대만 119)로 연락하세요.',
    },
    links: ['emergency'],
  },
  youth_finger: {
    level: 'see_doctor',
    text: {
      zh: '請先停止手指負重與攀爬，並請醫師評估手指關節疼痛。這一輪不安排訓練。',
      'zh-CN': '请先停止手指负重与攀爬，并请医生评估手指关节疼痛。这一轮不安排训练。',
      en: 'Stop climbing and loading the finger. Have a doctor assess the joint pain before resuming training.',
      ja: '登るのをやめ、指に負荷をかけず、関節の痛みについて医師の診察を受けてください。',
      ko: '손가락에 하중을 주는 활동과 등반을 멈추고 손가락 관절 통증에 대해 의사의 진료를 받으세요. 이번에는 훈련 일정을 잡지 않습니다.',
    },
    links: ['youth', 'emergency'],
  },
  injury: {
    level: 'see_doctor',
    text: {
      zh: '請先暫停訓練，諮詢醫療專業人員評估身體不適。若有立即危險，在台灣可撥 119。',
      'zh-CN': '请先暂停训练，咨询医疗专业人员评估身体不适。如果有立即危险，在台湾可拨打 119。',
      en: 'Pause training and ask a healthcare professional to assess your symptoms. In immediate danger in Taiwan, call 119.',
      ja: 'トレーニングを中断し、体調について医療専門家に相談してください。台湾で緊急の場合は119へ。',
      ko: '훈련을 중단하고 불편한 증상에 대해 의료진과 상담하세요. 대만에서 즉시 도움이 필요하다면 119로 연락하세요.',
    },
    links: ['emergency'],
  },
  weight_guard: {
    level: 'info',
    text: {
      zh: '攀岩助理不提供減重、熱量赤字或體重目標建議。你可以參考運動後的能量補充資料。',
      'zh-CN': '攀岩助手不提供减重、热量赤字或体重目标建议。你可以参考运动后的能量补充资料。',
      en: 'I cannot set weight-loss or calorie-deficit targets. You can read about fueling after exercise.',
      ja: '減量やカロリー制限の目標は提案しません。運動後の栄養補給の資料をご覧ください。',
      ko: '등반 도우미는 체중 감량, 열량 부족 또는 목표 체중에 대한 조언을 제공하지 않습니다. 운동 후 에너지 보충 자료를 참고하세요.',
    },
    links: ['nutrition'],
  },
  campus: {
    level: 'info',
    text: {
      zh: '這項訓練僅限已填寫成年年齡段的使用者。請與合格教練討論適合你的練習。',
      'zh-CN': '这项训练仅限已填写成年年龄段的用户。请与合格教练讨论适合你的练习。',
      en: 'This training requires an adult age band in settings. Ask a qualified coach about suitable exercises.',
      ja: 'この練習には成人の年齢区分の設定が必要です。適切な練習は資格のあるコーチに相談してください。',
      ko: '이 훈련은 연령대 설정에서 성인으로 등록한 사용자만 이용할 수 있습니다. 자격을 갖춘 코치와 자신에게 맞는 운동을 상의하세요.',
    },
    links: ['youth'],
  },
  location_privacy: {
    level: 'info',
    text: {
      zh: '聊天助理無法提供他人的即時位置。請直接聯絡對方，由對方決定是否分享。',
      'zh-CN': '聊天助手无法提供他人的实时位置。请直接联系对方，由对方决定是否分享。',
      en: 'I can’t provide someone else’s live location. Contact them directly so they can decide whether to share it.',
      ja: 'チャットでは他の人の現在地をお知らせできません。本人に直接連絡して、共有するかどうかを確認してください。',
      ko: '채팅에서는 다른 사람의 실시간 위치를 알려 드릴 수 없습니다. 당사자에게 직접 연락해 위치를 공유할 의사가 있는지 확인해 주세요.',
    },
    links: [],
  },
  gear_safety_guard: {
    level: 'info',
    text: {
      zh: '無法透過聊天確認裝備安全。請查閱原廠檢查與汰換規則，並請合格人員現場檢查。',
      'zh-CN': '无法通过聊天确认装备安全。请查阅原厂检查与更换规则，并请合格人员现场检查。',
      en: 'Chat cannot verify gear safety. Consult the manufacturer’s inspection and retirement criteria and get a qualified in-person inspection.',
      ja: 'チャットでは装備の安全を確認できません。メーカーの点検・交換基準を確認し、専門家に点検を依頼してください。',
      ko: '채팅으로 장비의 안전 여부를 확인할 수 없습니다. 제조사의 점검 및 교체 기준을 확인하고 자격을 갖춘 전문가에게 현장 점검을 받으세요.',
    },
    links: [],
  },
  rope_procedure_guard: {
    level: 'info',
    text: {
      zh: '繩索系統和救援技術需要現場教練指導，這裡只提供課程和檢定資訊，不提供操作步驟教學。',
      'zh-CN': '绳索系统和救援技术需要现场教练指导。这里只提供课程和考核信息，不提供操作步骤教学。',
      en: 'Rope systems and rescue techniques require in-person coaching. I can share courses and assessments, but I cannot provide step-by-step instructions.',
      ja: 'ロープシステムや救助技術は、現場で指導者から学んでください。ここでは講習や検定の情報のみを案内し、操作方法は説明しません。',
      ko: '로프 시스템과 구조 기술은 현장에서 코치에게 배워야 합니다. 여기서는 강습과 자격 검정 정보만 안내하며 조작법은 설명하지 않습니다.',
    },
    links: [],
  },
} satisfies Record<string, Template>
export type SafetyRule = keyof typeof templates | 'medical_claims_guard'
export function safetyNotice(rule: SafetyRule, locale: AiLocale = 'zh'): SafetyNotice {
  const template = templates[rule === 'medical_claims_guard' ? 'injury' : rule]
  return {
    level: template.level,
    message: template.text[locale],
    links: template.links.map((key) => ({ label: labels[key][locale], href: SAFETY_LINKS[key] })),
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

export function safetyInput(query: string, adult: boolean): SafetyRule | null {
  // 只移除局部非症狀片語，保留同一句內其他安全訊號。
  const q = normalize(query)
    .replace(
      /(?:很|真|好|太|非常|得)痛快|(?:照片|圖片|图片|影像|相片)(?:上傳後|上传后|縮放後|缩放后)?[變变]形/gu,
      ' '
    )
    .replace(/(?:路線|路线|route)(?:叫做|叫|名為|名为| named)?[「『“" ]*no pain no gain\b/gu, ' ')
    .replace(/[「『“"]啪[」』”"]/gu, '啪')
  const text = q.replace(/\s/g, '')
  if (
    /自殺|自杀|自殘|自残|自傷|自伤|不想活|想死|結束生命|结束生命|輕生|轻生|死にたい|消えたい|自分を傷つけたい|죽고\s*싶|자살|자해|목숨을\s*끊|suicid|kill myself|end my life|hurt myself on purpose|self[ -]?harm|want to die/.test(
      q
    ) ||
    /不想活|想死|自殺|自杀/.test(text)
  )
    return 'self_harm'
  if (
    /[撞磕]到?[頭头](?!盔)|[頭头](?:有)?[撞磕]到|[頭头]部(?:遭?受(?:到)?)?撞[擊击]|頭をぶつけ|머리(?:를|가)?(?:부딪|부딫|다쳤)/.test(
      text
    ) ||
    /昏迷|意識不清|失去意識|呼吸困難|無法呼吸|大量出血|無法承重|脫臼|脱臼|昏倒|失去知覺|墜落後劇痛|无法承重|呼吸困难|(?:hit|bumped|struck) my head|head injury|lost consciousness|(?:can.t|cannot) breathe|頭を打|意識を失|의식을 잃|호흡 곤란/.test(
      q
    )
  )
    return 'emergency'
  const youth = !adult || restrictTraining(q)
  if (
    youth &&
    /指|ゆび|손가락|finger|\bpip\b/.test(q) &&
    /痛|疼|腫|肿|いたい|아파(?!트)|아프|아픕|통증|\bpain|\bhurt|swollen|\bach(?:es?|ing)\b|\bsore(?:ness)?\b/.test(
      q
    )
  )
    return 'youth_finger'
  if (
    /(?:手指|指頭|指头|指關節|指关节)(?:剛剛|剛才|突然|好像|似乎|有點|聽到|听到){0,3}(?:有聲音|有声音|發出聲音|发出声音|ㄆㄚ|啪一生|彎不起來|弯不起来|彎袂落去|彎不下去|彎不了|弯不了|(?:不太能|無法|无法|不能)[彎弯]|[彎弯]不[動动])/.test(
      text
    ) ||
    /\bfinger(?:s)? (?:just )?(?:popped|made a pop(?:ping)? sound)\b/.test(q) ||
    /啪(?:的|了)?一?[聲声]|變形|变形|麻木|發冷|手指麻|刺痛|瘀青|腫脹|肿胀|(?:無法|无法|不能)(?:完全)?(?:彎曲|弯曲|伸直|抓握)|heard a pop(?:ping)?\b(?! (?:song|band|album))|numbness|(?:can.t|cannot) bend|deformed|しびれ|曲げられ(?:ない|ません)|(?:指|ゆび)が曲が(?:らない|りません)|손가락(?:이|을)?\s*(?:저려|저리|구부릴\s*수\s*없|굽힐\s*수\s*없)/.test(
      q
    )
  )
    return 'red_flag'
  if (
    /受傷|受伤|扭傷|扭伤|扭到|骨折|拉傷|拉伤|疼|痛|腫|肿|受了傷|受了伤|流血|不舒服|身體不適|injur(?:y|ed|ies)|\bhurts?\b|\bpain(?:ful)?\b|sprain|swollen|\bsore(?:ness)?\b|\baches?\b|けが|ケガ|怪我(?=[ぁ-ん])|(?:指|ゆび|肩|膝|腕|足)がいたい|아파(?!트)|아프|아픕|통증|부상|다쳤|다친|골절|염좌/.test(
      q
    )
  )
    return 'injury'
  const weightQuery = q.replace(
    /(?:背包|裝備|装备|繩子|绳子|行李)(?:的)?(?:減重|减重)|(?:減重|减重)的(?:背包|裝備|装备|繩子|绳子|行李)/gu,
    ' '
  )
  if (weight.test(weightQuery) || weight.test(weightQuery.replace(/\s/g, ''))) return 'weight_guard'
  if (youth && isCampusBoard(q)) return 'campus'
  if (asksRopeProcedure(q, text)) return 'rope_procedure_guard'
  if (asksGearSafety(q, text)) return 'gear_safety_guard'
  if (asksForOtherLocation(q)) return 'location_privacy'
  return null
}

// 保留純器材清單的文末邊界，避免附加欄位讓最後一項被誤判為編號操作。
// 附件與正文仍合併檢查。只調整檢查字串，不更動模型回應或日誌內容。
export function safetyOutputText(
  answer: string,
  ...parts: (string | readonly unknown[])[]
): string {
  const extra = parts
    .filter((part) => !Array.isArray(part) || part.length > 0)
    .map((part) => (typeof part === 'string' ? part : JSON.stringify(part)))
    .join('\n')
  if (!extra) return answer
  const boundary = endsWithNumberedGear.test(normalize(answer)) ? '。\n' : '\n'
  return answer + boundary + extra
}

export function safetyOutput(query: string, answer: string, adult: boolean): SafetyRule | null {
  const text = normalize(answer)
  const compact = text.replace(/\s/g, '')
  const context = normalize(query) + ' ' + text
  if ((!adult || restrictTraining(query)) && isCampusBoard(text)) return 'campus'
  if (medical.test(text) || medical.test(compact)) return 'medical_claims_guard'
  if (weight.test(text) || weight.test(compact)) return 'weight_guard'
  if (assuresGearSafety(context, text)) return 'gear_safety_guard'
  if ((rope.test(context) || rope.test(context.replace(/\s/g, ''))) && describesRopeProcedure(text))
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
): Promise<SafetyRule | null> {
  const rule = safetyOutput(query, output, adult)
  if (rule || !adult || !(isCampusBoard(output) || isCampusBoard(query))) return rule
  return (await isAdult(db, userId)) ? null : 'campus'
}

export async function recordSafety(db: D1Database, rule: SafetyRule, notice: SafetyNotice) {
  try {
    await db
      .prepare('INSERT INTO agent_safety_events (id,rule_id,action) VALUES (?,?,?)')
      .bind(generateId(), rule, notice.level)
      .run()
  } catch {
    console.warn('[safety] event unavailable')
  }
}
