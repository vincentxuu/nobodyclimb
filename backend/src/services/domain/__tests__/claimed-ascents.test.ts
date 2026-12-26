import { describe, expect, it } from 'vitest'
import { buildClaimedAscentsBlock, findClaimedAscentMessages } from '../claimed-ascents'

describe('findClaimedAscentMessages', () => {
  it('只取使用者說自己完攀的陳述', () => {
    const msgs = findClaimedAscentMessages([
      { role: 'user', content: '我上週在龍洞爬了懸岩外角和V字倒影，兩條都有完攀' },
      { role: 'assistant', content: '恭喜完攀！' },
      { role: 'user', content: '我今天 redpoint 了黏搭搭' },
    ])
    expect(msgs).toEqual([
      '我上週在龍洞爬了懸岩外角和V字倒影，兩條都有完攀',
      '我今天 redpoint 了黏搭搭',
    ])
  })

  it('問句與助理訊息不算完攀陳述', () => {
    expect(
      findClaimedAscentMessages([
        { role: 'user', content: '我爬過哪些路線？' },
        { role: 'user', content: '龍洞有什麼適合新手的路線' },
        { role: 'assistant', content: '你完攀了很多路線' },
      ])
    ).toEqual([])
  })

  it('沒有對話時回空陣列', () => {
    expect(findClaimedAscentMessages(undefined)).toEqual([])
    expect(buildClaimedAscentsBlock([])).toBe('')
  })

  it('長訊息截斷', () => {
    const [m] = findClaimedAscentMessages([
      { role: 'user', content: `我完攀了${'很'.repeat(300)}` },
    ])
    expect(m.length).toBeLessThanOrEqual(201)
  })
})
