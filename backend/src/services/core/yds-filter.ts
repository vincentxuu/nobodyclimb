import { gradeToNumeric } from './climbing-schema'

export interface YdsFilter {
  grade?: string
  grade_min?: string
  grade_max?: string
}

// 數字簡寫須有攀登語境，避免把「12 條」「12 米」、V12、日期當難度。
const GRADE =
  /(?<![a-z\d./#第-])(5\.(?:1[0-5]|\d)|1[0-5])([a-d]?)(?![a-z\d/]|\.\d)(?:\s*(?:到|至|~|～|–|-)\s*(5\.(?:1[0-5]|\d)|1[0-5])([a-d]?)(?![a-z\d/]|\.\d))?(?:\s*\+?\s*(?:含|及|或)?(以上|以下))?/gi

function canonical(value: string, suffix: string): string {
  return (value.startsWith('5.') ? value : '5.' + value) + suffix.toLowerCase()
}

export function parseYdsFilter(query: string): YdsFilter {
  const text = query.normalize('NFKC').trim()
  for (const match of text.matchAll(GRADE)) {
    const [token, first, suffix, last, lastSuffix, bound] = match
    const before = text.slice(0, match.index).trimEnd()
    const after = text.slice(match.index + token.length).trimStart()
    if (/^(?:條|米|公尺|公分|個|次|歲|年|月|日|號|點|分鐘|小時|顆|m\b|bolts?\b)/i.test(after))
      continue
    if (/(?:不要|不想|排除)(?:爬|推薦)?$/.test(before)) continue
    // 能力與目標同時存在時，以想爬的級數為準。
    if (
      /(?:爬過|爬完|完攀|目前|程度約|現在|平常|能爬|爬了)[^，。！？,!?]{0,10}$/.test(before) &&
      /想|推薦|挑戰|目標|下一條/.test(after)
    )
      continue
    if (
      !first.startsWith('5.') &&
      !suffix &&
      !last &&
      !bound &&
      token !== text &&
      !/^(?:的\s*)?(?:路線|運動攀登|傳統攀登|運動攀|傳統攀|運攀|傳攀|攀岩|可以爬|能爬|推薦|經典)/.test(
        after
      ) &&
      !/(?:爬|試|挑戰|難度|級數|目標|推薦)(?:第一條)?$/.test(before)
    )
      continue
    const grade = canonical(first, suffix)
    if (last) return { grade_min: grade, grade_max: canonical(last, lastSuffix) }
    if (bound === '以上') return { grade_min: grade }
    if (bound === '以下') return { grade_max: grade }
    return { grade }
  }
  return {}
}

export function ydsNumericRange(filter: YdsFilter): { $gte: number; $lte: number } | null {
  const low = filter.grade ?? filter.grade_min
  const high = filter.grade ?? filter.grade_max
  if (!low && !high) return null
  // 5.12 包含 a–d，單邊條件補齊 YDS 範圍。
  return {
    $gte: low ? gradeToNumeric(low) : 0,
    $lte: high ? gradeToNumeric(high) + (/[a-d]$/.test(high) ? 0 : 3) : 153,
  }
}
