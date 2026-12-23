import { describe, expect, it } from 'vitest'
import { injectRouteLinks } from '../../core/documents'
import { formatSubAgentResult, normalizeGatheredContext } from '../sub-agents/types'
import { recommendTool } from '../tools/recommend'
import { mergeSources, toAISource } from '../tools/route-sources'
import { searchCragsTool } from '../tools/search-crags'
import { searchRoutesTool } from '../tools/search-routes'

// 重現：Agent tool 必須保留結構化來源（url），否則 post_loop 無法注入站內連結
describe('agent route sources（站內連結重現測試）', () => {
  it('recommend.formatResult 保留 metadata.sources（含 url）', () => {
    const r = recommendTool.formatResult({
      recommendations: [
        {
          id: 'route-gufeng',
          title: '古風',
          excerpt: '龍洞 · 5.11c',
          text: '古風路線描述',
          url: '/crag/longdong/route/route-gufeng',
          score: 0.9,
          latestVideoUrl: 'https://youtube.com/watch?v=abc123',
        },
      ],
      count: 1,
    })
    const sources = r.metadata?.sources as Array<{ url?: string }> | undefined
    expect(sources).toBeDefined()
    expect(sources).toHaveLength(1)
    expect(sources?.[0].url).toBe('/crag/longdong/route/route-gufeng')
  })

  it('search_routes.formatResult 保留 metadata.sources（含 url）', () => {
    const r = searchRoutesTool.formatResult({
      results: [
        {
          id: 'route-xidao',
          title: '西道',
          excerpt: '龍洞 · 5.11c',
          text: '西道路線描述',
          url: '/crag/longdong/route/route-xidao',
          score: 0.8,
        },
      ],
      count: 1,
    })
    const sources = r.metadata?.sources as Array<{ url?: string }> | undefined
    expect(sources).toBeDefined()
    expect(sources).toHaveLength(1)
  })

  it('search_crags.formatResult 保留 metadata.sources（type=crag）', () => {
    const r = searchCragsTool.formatResult({
      results: [
        {
          id: 'crag-longdong',
          title: '龍洞',
          excerpt: '東北角',
          text: '龍洞岩場描述',
          url: '/crag/crag-longdong',
        },
      ],
      count: 1,
    })
    const sources = r.metadata?.sources as Array<{ type?: string }> | undefined
    expect(sources).toHaveLength(1)
    expect(sources?.[0].type).toBe('crag')
  })

  it('injectRouteLinks 把路線名稱換成站內連結並附上影片連結', () => {
    const answer = injectRouteLinks('推薦你爬古風，難度 5.11c。', [
      toAISource({
        id: 'route-gufeng',
        type: 'route',
        title: '古風',
        url: '/crag/longdong/route/route-gufeng',
        excerpt: '龍洞 · 5.11c',
        latestVideoUrl: 'https://youtube.com/watch?v=abc123',
      }),
    ])
    expect(answer).toContain('[古風](/crag/longdong/route/route-gufeng)')
    expect(answer).toContain('[觀看影片](https://youtube.com/watch?v=abc123)')
  })

  describe('同一路線只補一次影片', () => {
    const url = '/crag/kenting/route/KT-SW-015'
    const video = 'https://youtube.com/watch?v=abc123'
    const link = `[觀看影片](${video})`
    const source = toAISource({
      type: 'route',
      id: 'KT-SW-015',
      title: 'Happy Crimper',
      url,
      latestVideoUrl: video,
    })

    it.each([
      'Happy Crimper',
      '**Happy Crimper**',
      `[Happy Crimper](${url})`,
    ])('保留 %s 描述末尾已有的影片，重複執行不會多加按鈕', (title) => {
      const answer = injectRouteLinks(`- ${title}，5.12a，小摳點。 ${link}\n再試 Happy Crimper。`, [
        source,
      ])
      expect(answer.split(link)).toHaveLength(2)
      expect(answer.split(url)).toHaveLength(3)
      expect(injectRouteLinks(answer, [source])).toBe(answer)
    })

    it('同名路線依實際網址配對影片，不猜測裸名稱或外部連結', () => {
      const a = { ...source, title: '無名' }
      const b = {
        ...a,
        id: 'B',
        url: '/crag/kenting/route/B',
        latestVideoUrl: 'https://youtu.be/other',
      }
      const text = '無名、**無名**、[無名](https://example.com)、[無名](/crag/kenting/route/B)'
      const expected = text + ' [觀看影片](https://youtu.be/other)'
      expect(injectRouteLinks(text, [a, b])).toBe(expected)
      expect(injectRouteLinks(expected, [b, a])).toBe(expected)
      expect(injectRouteLinks('[無名](/crag/kenting/route/B)', [a])).toBe(
        '[無名](/crag/kenting/route/B)'
      )
    })

    it.each(['---SUGGESTIONS---', '---\nSUGGESTIONS---'])('不將影片注入追問 %s', (marker) => {
      const raw = '推薦下列幾條。\n' + marker + '\n1. 錦蛇的難度如何？'
      expect(injectRouteLinks(raw, [{ ...source, title: '錦蛇' }])).toBe(raw)
    })

    it('不改寫較長名稱中的短名或既有連結中的路線名', () => {
      const short = { ...source, title: '錦蛇' }
      const long = {
        ...source,
        title: '白色錦蛇',
        url: '/crag/kenting/route/B',
        latestVideoUrl: undefined,
      }
      const raw = '[白色錦蛇](/crag/kenting/route/B) 和 [錦蛇資料](https://example.com)'
      expect(injectRouteLinks(raw, [short, long])).toBe(raw)
      expect(injectRouteLinks('白色錦蛇', [short, long])).toBe('[白色錦蛇](/crag/kenting/route/B)')
    })

    it('保留其他語言的影片標籤而不補第二支相同影片', () => {
      const raw = `[Happy Crimper](${url})，5.12a。 [Watch video](${video})`
      expect(injectRouteLinks(raw, [source])).toBe(raw)
    })

    it('兩條路線共用影片時各自保留一個按鈕', () => {
      const other = { ...source, id: 'other', title: '另一條', url: '/crag/kenting/route/other' }
      const result = injectRouteLinks(`Happy Crimper ${link} ${link}\n另一條`, [source, other])
      expect(result.split('\n').map((line) => line.split(link).length - 1)).toEqual([1, 1])
      expect(injectRouteLinks(result, [source, other])).toBe(result)
    })

    it('同一影片的 www 別名只保留一次，保留不同時間戳', () => {
      const alias = link.replace('youtube.com', 'www.youtube.com')
      const timestamp = `[觀看影片](${video}&t=20)`
      expect(injectRouteLinks(`Happy Crimper ${alias} ${link} ${timestamp}`, [source])).toBe(
        `[Happy Crimper](${url}) ${alias} ${timestamp}`
      )
    })

    it('先出現純文字後出現粗體時，只在首處補影片', () => {
      expect(injectRouteLinks('Happy Crimper 和 **Happy Crimper**', [source])).toBe(
        `[Happy Crimper](${url}) ${link} 和 [**Happy Crimper**](${url})`
      )
    })

    it('去除同一來源已重複的影片按鈕，保留其他影片', () => {
      const other = '[觀看影片](https://youtube.com/watch?v=another)'
      expect(injectRouteLinks(`Happy Crimper ${link}，小摳點。 ${link}\n${other}`, [source])).toBe(
        `[Happy Crimper](${url}) ${link}，小摳點。\n${other}`
      )
    })
  })

  it('無 url 的來源不會被注入（避免誤殺純文字）', () => {
    const answer = injectRouteLinks('推薦你爬古風。', [])
    expect(answer).toBe('推薦你爬古風。')
  })

  it('mergeSources 依 type:id 去重', () => {
    const merged = mergeSources([
      [{ id: 'r1', type: 'route', title: '古風', url: '/crag/x/route/r1' }],
      [
        { id: 'r1', type: 'route', title: '古風', url: '/crag/x/route/r1' },
        { id: 'c1', type: 'crag', title: '龍洞', url: '/crag/c1' },
      ],
    ])
    expect(merged).toHaveLength(2)
  })

  it('normalizeGatheredContext 相容字串與物件', () => {
    expect(normalizeGatheredContext('純文字')).toEqual({ context: '純文字', sources: [] })
    const obj = normalizeGatheredContext({
      context: 'ctx',
      sources: [{ id: 'r1', type: 'route', title: '古風', url: '/u' }],
    })
    expect(obj.context).toBe('ctx')
    expect(obj.sources).toHaveLength(1)
  })

  it('formatSubAgentResult 透傳 sources 到 metadata', () => {
    const r = formatSubAgentResult({
      answer: '推薦古風',
      tokensUsed: 10,
      subAgent: 'recommend_agent',
      sources: [{ id: 'r1', type: 'route', title: '古風', url: '/u' }],
    })
    expect(r.content).toBe('推薦古風')
    expect((r.metadata?.sources as Array<{ title: string }> | undefined)?.[0].title).toBe('古風')
  })
})
