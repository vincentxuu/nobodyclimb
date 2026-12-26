import { render, screen } from '@testing-library/react'
import type { Root } from 'hast'
import { ChatMessage } from '../ChatMessage'
import { dedupeRouteVideos, RouteVideoIcon, rehypeRouteVideos, routeVideoKey } from '../RouteVideo'

jest.mock('@/components/ai-elements/tool-activity', () => ({ ToolActivity: () => null }))
jest.mock('@/i18n/navigation', () => ({ Link: 'a' }))
jest.mock('@/lib/api/ai', () => ({ useSubmitFeedback: () => ({ mutate: jest.fn() }) }))
jest.mock('../SourceCard', () => ({ SourceCard: () => null }))

const route = '[Happy Crimper](/crag/kenting/route/KT-SW-015)'
const url = 'https://youtube.com/watch?v=V37qalaiCsM'
const video = `[觀看影片](${url})`
const legacy = `- ${route} ${video}，5.12a，小摳點。 ${video}`

it('影片圖示保留可讀名稱', () => {
  render(<RouteVideoIcon route="Happy Crimper" />)
  expect(screen.getByText('在 YouTube 觀看「Happy Crimper」的影片')).toBeInTheDocument()
  expect(screen.queryByText('觀看影片')).not.toBeInTheDocument()
})

it('兩個入口的提問都用一個純文字氣泡，不顯示分離的頭像', () => {
  const { container } = render(
    <ChatMessage message={{ id: '1', role: 'user', content: '[我的問題](url)' }} />
  )
  expect(screen.getByText('[我的問題](url)')).toBeInTheDocument()
  expect(container.querySelector('svg')).toBeNull()
})

it('過往路線答案略去重複的範例描述，不更動實際描述', () => {
  expect(dedupeRouteVideos(legacy + '路線描述或比較說明。路線描述或比較說明。')).toBe(
    '- ' + route + ' ' + video + '，5.12a，小摳點。'
  )
})

it('全頁只替換連結內容，保留 Streamdown 的連結處理', () => {
  const anchor = (href: string, value: string) => ({
    type: 'element' as const,
    tagName: 'a',
    properties: { href },
    children: [{ type: 'text' as const, value }],
  })
  const tree: Root = {
    type: 'root',
    children: [
      anchor('/crag/kenting/route/KT-SW-015', 'Happy Crimper'),
      anchor(url, '觀看影片'),
      anchor(url, '影片作者'),
      anchor('https://example.org', '觀看影片'),
    ],
  }
  rehypeRouteVideos()(tree)
  expect(tree.children[1]).toMatchObject({
    tagName: 'a',
    properties: { href: url },
    children: [{ tagName: 'route-video-icon', properties: { route: 'Happy Crimper' } }],
  })
  expect(tree.children[2]).toEqual(anchor(url, '影片作者'))
  expect(tree.children[3]).toEqual(anchor('https://example.org', '觀看影片'))
})

it('同一支影片可出現在不同路線，保留時間戳，去重後可再次處理', () => {
  const second = '[龍珠](/crag/kenting/route/KT-DW-005)'
  const timestamp = `[觀看影片](${url}&t=24)`
  const alias = video.replace('youtube.com', 'www.youtube.com')
  const text = dedupeRouteVideos(`${route} ${video} ${alias} ${timestamp}\n${second} ${video}`)
  expect(text).toBe(`${route} ${video} ${timestamp}\n${second} ${video}`)
  expect(dedupeRouteVideos(text)).toBe(text)
})

it('不更動一般影片、程式碼與非 YouTube 網址', () => {
  const code = ['```', legacy, '```', `${route} \`${video}\` ${video}`, video, video].join('\n')
  expect(dedupeRouteVideos(code)).toBe(code)
  expect(routeVideoKey('觀看影片', 'https://youtube.com.example.org/watch?v=abc')).toBeNull()
  expect(routeVideoKey('影片介紹', url)).toBeNull()
  expect(routeVideoKey('觀看影片', 'https://youtu.be/V37qalaiCsM')).toEqual(
    routeVideoKey('觀看影片', url)
  )
})

const textNode = (value: string) => ({ type: 'text' as const, value })
const linkNode = (href: string, value: string) => ({
  type: 'element' as const,
  tagName: 'a',
  properties: { href },
  children: [textNode(value)],
})

it.each([
  '首選 ',
  '首選 ⛰ ',
  '首選 🏔️ ⛰️ ',
])('路線不依賴模型的山形符號，影片從段尾移到名稱旁 (%s)', (prefix) => {
  const href = '/crag/kenting/route/KT-SW-015'
  const tree: Root = {
    type: 'root',
    children: [
      textNode(prefix),
      linkNode(href, 'Happy Crimper'),
      textNode('，5.12a，小摳點。 '),
      linkNode(url, '觀看影片'),
    ],
  }
  rehypeRouteVideos()(tree)
  expect(tree.children).toMatchObject([
    textNode('首選 '),
    {
      properties: { href },
      children: [{ tagName: 'route-mountain-icon' }, textNode('Happy Crimper')],
    },
    {
      properties: { href: url },
      children: [{ tagName: 'route-video-icon', properties: { route: 'Happy Crimper' } }],
    },
    textNode('，5.12a，小摳點。'),
  ])
})

it('同段多條路線支援粗體、時間戳，不幫無影片路線加按鈕', () => {
  const first = linkNode('/crag/kenting/route/A', '⛰ 12 Plus')
  const second = linkNode('/crag/kenting/route/B', 'Project')
  const tree: Root = {
    type: 'root',
    children: [
      { type: 'element', tagName: 'strong', properties: {}, children: [first] },
      textNode('，16m。 '),
      linkNode(url + '&t=20', 'Watch video'),
      textNode('，另有 '),
      second,
      textNode('，10m。'),
      linkNode(url, '比賽精華'),
    ],
  }
  rehypeRouteVideos()(tree)
  expect(tree.children[0]).toMatchObject({
    tagName: 'strong',
    children: [{ children: [{ tagName: 'route-mountain-icon' }, textNode('12 Plus')] }],
  })
  expect(tree.children[1]).toMatchObject({
    properties: { href: url + '&t=20' },
    children: [{ properties: { route: '12 Plus' } }],
  })
  expect(tree.children[4]).toMatchObject({
    children: [{ tagName: 'route-mountain-icon' }, textNode('Project')],
  })
  expect(tree.children[6]).toEqual(linkNode(url, '比賽精華'))
})

it('不跨行移動影片，不更動岩場、一般文字和程式碼', () => {
  const crag = linkNode('/crag/kenting', '墾丁')
  const code = {
    type: 'element' as const,
    tagName: 'code',
    properties: {},
    children: [textNode('⛰ [錦蛇](/crag/test/route/1)')],
  }
  const tree: Root = {
    type: 'root',
    children: [
      textNode('⛰ '),
      crag,
      code,
      linkNode('/crag/kenting/route/A', 'A'),
      textNode('。\n其他：'),
      linkNode(url, '觀看影片'),
    ],
  }
  rehypeRouteVideos()(tree)
  expect(tree.children.slice(0, 3)).toEqual([textNode('⛰ '), crag, code])
  expect(tree.children[4]).toEqual(textNode('。\n其他：'))
  expect(tree.children[5]).toMatchObject({ children: [{ properties: { route: '' } }] })
})
