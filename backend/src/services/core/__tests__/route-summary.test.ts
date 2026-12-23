import { describe, expect, it } from 'vitest'
import { formatRouteSummary, formatSqlRowForLLM, normalizeResponseFormat } from '../documents'

describe('推薦路線句末標點', () => {
  it.each([
    ['指力路線', '指力路線。'],
    ['指力路線。 ', '指力路線。'],
    ['動作很有趣！', '動作很有趣！'],
    ['A short crux.', 'A short crux.'],
  ])('保留原有句尾並在影片前補齊缺少的句號 %s', (description, expected) => {
    expect(formatRouteSummary({ name: '落山風', description }, 'https://example.org/video')).toBe(
      `⛰ 落山風，${expected} [觀看影片](https://example.org/video)`
    )
  })

  it('SQL 額外欄位不會在驚嘆號後補逗號', () => {
    expect(formatSqlRowForLLM({ name: '龍珠', description: '動作有趣！', bolt_count: 4 })).toBe(
      '⛰ 龍珠，動作有趣！bolt 數：4。'
    )
  })

  it('清除模型在影片前和行尾重複的句號，保留路線名稱、級數與連結', () => {
    const text = 'K.O.T. 5.12b，外傾岩面。。 [觀看影片](https://example.org/v)\n動作有趣！。'
    expect(normalizeResponseFormat(text)).toBe(
      'K.O.T. 5.12b，外傾岩面。 [觀看影片](https://example.org/v)\n動作有趣！'
    )
  })
})

it('移除路線範例中重複或單次的占位句，保留實質內容與連結', () => {
  const route = '首選 ⛰ [高檔快扣](/crag/longdong/route/1)，難度等級：5.10d，路線長度：28m。'
  const video = ' [觀看影片](https://youtu.be/abc)'
  const note = '請查看路線描述或比較說明。'
  const raw = `${route}路線描述或比較說明。 路線描述或比較說明。${video}\n- ⛰ 斜線。描述。注意落石。\n${note}`
  expect(normalizeResponseFormat(raw)).toBe(`${route}${video}\n- ⛰ 斜線。注意落石。\n${note}`)
})
