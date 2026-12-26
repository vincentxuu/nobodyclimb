import type { AISource } from '@nobodyclimb/types'
import { describe, expect, it } from 'vitest'
import { scoreRoutes } from '../lib/golden-routes'

function route(id: string, title: string): AISource {
  return {
    id: 'doc-' + id,
    type: 'route',
    url: '/crag/kenting/route/' + id,
    title,
    score: 1,
    excerpt: '墾丁 · 5.10d · 運攀 · 陽光牆',
    route_details: { grade: '5.10d', crag_name: '墾丁', area_name: '陽光牆', route_type: 'sport' },
  }
}

const first = route('a', '斜陽')
const second = route('b', '新竹客家人')
const third = route('c', '三')
const fourth = route('d', '四')
const sources = [first, second, third, fourth]
const link = (s: AISource) => `[**${s.title}**](${s.url})`
const answer = `首選 ⛰ ${link(first)}（5.10d）\n- ${link(second)}\n- 挑戰 ${link(third)}`
const three = { min: 3, max: 3 }

describe('Golden 路線驗收', () => {
  it('只計正文的唯一站內路線 ID，包含首選與挑戰，不以來源筆數替代', () => {
    expect(scoreRoutes(answer, sources, three)).toEqual([])
    expect(scoreRoutes(`${answer}\n---SUGGESTIONS---\n${link(fourth)}`, sources, three)).toEqual([])
    expect(scoreRoutes(`${answer}\n- ${link(fourth)}`, sources, three)).toContainEqual(
      expect.stringContaining('實際 4 條')
    )
    expect(scoreRoutes(`${answer}\n- ${link(first)}`, sources, three)).toContainEqual(
      expect.stringContaining('重複')
    )
    expect(scoreRoutes(answer + '\n- 無名 5.10d', sources, three)).toContain('路線列缺少站內連結')
    expect(scoreRoutes('墾丁 5.10a、5.10d 有三條可爬', sources, three)).not.toEqual([])
    expect(scoreRoutes(link(first), sources, { excludeIds: ['a'] })).not.toEqual([])
    expect(scoreRoutes(link(second), sources, { excludeNames: ['新竹客家人'] })).not.toEqual([])
  })

  it('拒絕不存在、錯名、錯級或缺少結構化資料的路線', () => {
    expect(scoreRoutes(link(first), [second], {})).not.toEqual([])
    expect(scoreRoutes(link(first).replace('斜陽', '別名'), sources, {})).not.toEqual([])
    expect(scoreRoutes(link(first) + ' 5.12a', sources, {})).not.toEqual([])
    expect(scoreRoutes(link(first), [{ ...first, route_details: undefined }], {})).not.toEqual([])
  })

  it('依來源檢查岩場、岩區、類型和 YDS 整級與子級', () => {
    const rule = {
      crag: '墾丁',
      area: '陽光牆',
      gradeMin: '5.9',
      gradeMax: '5.10',
      routeType: 'sport',
    }
    expect(scoreRoutes(link(first), sources, rule)).toEqual([])
    for (const extra of [
      { crag: '龍洞' },
      { area: '舊牆' },
      { routeType: 'trad' },
      { gradeMax: '5.10c' },
      { gradeMin: '5.11a', gradeMax: '5.11b' },
    ]) {
      expect(scoreRoutes(link(first), sources, { ...rule, ...extra })).not.toEqual([])
    }
  })

  it('區分警告與推薦，不能用首選附註封閉混過', () => {
    const closed = {
      ...second,
      route_details: { ...second.route_details, closure: 'closed' as const },
    }
    const options = [first, closed]
    const rule = { min: 1, max: 1 }
    expect(
      scoreRoutes(`${link(first)}\n提醒：${link(closed)} 已封閉，不建議攀登。`, options, rule)
    ).toEqual([])
    expect(scoreRoutes(`首選 ${link(closed)} 已封閉。`, options, rule)).not.toEqual([])
    expect(scoreRoutes(link(closed), options, rule)).not.toEqual([])
  })

  it('不足須有明文說明，不能拿零筆回答冒充推薦', () => {
    const two = `${link(first)}、${link(second)}`
    const rule = { ...three, allowShortfall: true }
    expect(scoreRoutes(two, [first, second], rule)).not.toEqual([])
    expect(
      scoreRoutes('本次列出 2 條，少於你指定的 3 條。\n' + two, [first, second], rule)
    ).toEqual([])
    expect(scoreRoutes('候選不足', [], rule)).not.toEqual([])
  })

  it('必要 ID 只看正文選取的路線，不能只出現在來源', () => {
    expect(scoreRoutes(link(first), sources, { requiredIds: ['a'] })).toEqual([])
    expect(scoreRoutes(link(first), sources, { requiredIds: ['a', 'b'] })).not.toEqual([])
  })

  it('突破須有較難路線或同級不同風格，說要挑戰但只列原級不算', () => {
    const rule = { ...three, challengeFrom: '5.10d' }
    expect(scoreRoutes(answer, sources, rule)).not.toEqual([])
    expect(scoreRoutes(answer + '，可嘗試不同風格的裂隙。', sources, rule)).toEqual([])
    const harder = { ...third, route_details: { ...third.route_details, grade: '5.11a' } }
    expect(scoreRoutes(answer, [first, second, harder], rule)).toEqual([])
    const easier = { ...third, route_details: { ...third.route_details, grade: '5.10c' } }
    expect(
      scoreRoutes(answer + '，可嘗試不同風格的裂隙。', [first, second, easier], rule)
    ).not.toEqual([])
  })

  it('同名不同 ID 按各自網址匹配影片，無影片不得編造', () => {
    const a = { ...route('1', '無名'), latestVideoUrl: 'https://youtube.com/watch?v=one' }
    const b = { ...route('2', '無名'), latestVideoUrl: 'https://youtube.com/watch?v=two' }
    const video = (id: string) => `[觀看影片](https://youtu.be/${id})`
    const valid = `${link(a)} ${video('one')}、${link(b)} ${video('two')}`
    expect(scoreRoutes(valid, [a, b], { requireVideo: true })).toEqual([])
    expect(scoreRoutes(valid.replace('one', 'two'), [a, b], {})).not.toEqual([])
    expect(scoreRoutes(valid + video('two'), [a, b], {})).not.toEqual([])
    expect(scoreRoutes(link(a), [a], { requireAvailableVideos: true })).not.toEqual([])
    expect(scoreRoutes(link(first) + video('one'), sources, {})).not.toEqual([])
    expect(scoreRoutes(link(first), sources, { requireVideo: true })).not.toEqual([])
  })

  it('純欄位不強求理由，實際有描述才檢查，禁止範例占位句', () => {
    const rule = { requireReason: true }
    const described = [{ ...first, excerpt: '外傾岩壁，可練習腳法。' }]
    expect(scoreRoutes(link(first), sources, rule)).toEqual([])
    expect(scoreRoutes(link(first) + '。路線描述或比較說明。', sources, rule)).not.toEqual([])
    expect(scoreRoutes(link(first), described, rule)).not.toEqual([])
    expect(scoreRoutes(link(first) + ' 這條適合練習腳法。', described, rule)).toEqual([])
  })
})

it('完攀紀錄、比較、僅嘗試以及重述不算新推薦，清單重複仍失敗', () => {
  const history = `你已完成「${link(first)}」（5.10d），而「${link(second)}」（5.10d）只是試過、尚未完攀。`
  const picks = `- ⛰ ${link(second)}，這條的風格與${link(first)}截然不同。\n- ${link(third)}，${link(second)}是短路線，${link(third)}則是另一種風格。`
  const recap = `整體建議：若想把「${link(second)}」先解決，最後挑戰${link(third)}。`
  const rule = { min: 2, max: 2, excludeIds: ['a'], requiredIds: ['b'] }
  const body = [history, picks, recap].join('\n')
  expect(scoreRoutes(body, sources, rule)).toEqual([])
  expect(scoreRoutes(history, sources, rule)).toContain('b：正文缺少指定路線')
  expect(scoreRoutes(body + '\n首選 ' + link(first), sources, rule)).toContain(
    'a：推薦了應排除的路線'
  )
  for (const repeat of ['- ', '2. ', '推薦 ', '首選 ']) {
    expect(scoreRoutes(body + '\n' + repeat + link(second), sources, rule)).toContain('b：重複推薦')
  }
  expect(scoreRoutes(link(first) + '、' + link(first), sources, {})).toContain('a：重複推薦')
  expect(scoreRoutes(body + '\n總結：最後挑戰' + link(fourth), sources, rule).join()).toContain(
    '實際 3 條'
  )
})

it('同句排除前一條，仍需核對後面的推薦', () => {
  const body = `排除${link(first)}後推薦${link(second)}`
  expect(scoreRoutes(body, sources, { max: 1, excludeIds: ['a'], requiredIds: ['b'] })).toEqual([])
  expect(scoreRoutes(body, sources, { excludeIds: ['b'] })).toContain('b：推薦了應排除的路線')
})

it('同批路線描述中的共用錨點連結不算重複推薦', () => {
  const answer = `- ${link(first)}\n- ${link(second)}。與 <${link(first)}> 或 <信義> 共用 Anchor`
  expect(scoreRoutes(answer, sources, { min: 2, max: 2 })).toEqual([])
  expect(scoreRoutes(answer + '\n- ' + link(first), sources, {})).toContain('a：重複推薦')
})
