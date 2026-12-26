import { describe, expect, it } from 'vitest'
import { hasSimilarRouteIntent } from '../nlp'

describe('hasSimilarRouteIntent', () => {
  it.each([
    '什麼是 redpoint？和 onsight 有什麼不同？',
    'RP 是什麼意思？',
    'red point 和 flash 差在哪',
    '攀岩的 rp 怎麼算',
  ])('只是問 redpoint 術語，不當成找類似路線：%s', (q) => {
    expect(hasSimilarRouteIntent(q)).toBe(false)
  })

  it.each([
    '我剛 rp 了一陽指，還有什麼可以爬？',
    '昨天 RP 完鏈條，接下來爬哪條？',
    '我 redpoint 了飛簷',
    '有沒有跟一陽指差不多的路線',
    '爬完鏈條之後下一條爬什麼',
  ])('完攀某條路線後找類似路線：%s', (q) => {
    expect(hasSimilarRouteIntent(q)).toBe(true)
  })
})
