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
