import type { AISource } from '@nobodyclimb/types'
import { render, screen } from '@testing-library/react'
import type { Element, Root } from 'hast'
import { RouteSummary, routeSummaryPlugin, stripRepeatedDetails } from '../RouteSummary'
import { rehypeRouteVideos } from '../RouteVideo'
import { SourceCard } from '../SourceCard'

jest.mock('@/i18n/navigation', () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={'/ja' + href}>{children}</a>
  ),
}))

const href = '/crag/kenting/route/A'
const details = {
  grade: '5.12c',
  route_type: 'sport' as const,
  crag_name: '墾丁',
  area_name: '陽光牆',
  length: '16m',
}
const source: AISource = {
  type: 'route',
  id: 'A',
  title: '12 Plus',
  url: href,
  score: 0,
  excerpt: '',
  route_details: details,
}
const text = (value: string) => ({ type: 'text' as const, value })
const link = (value: string, url: string): Element => ({
  type: 'element',
  tagName: 'a',
  properties: { href: url },
  children: [text(value)],
})

it.each([true, false])('影片在前或段尾時，卡片僅顯示一組欄位且保留描述與警示 (%s)', (first) => {
  const video = link('觀看影片', 'https://youtu.be/test')
  const body = text(
    '，難度等級：5.12c，類型：運攀，岩場：墾丁，岩場區域：陽光牆，路線長度：16m，指力路線。注意落石。'
  )
  const paragraph: Element = {
    type: 'element',
    tagName: 'p',
    properties: {},
    children: [
      text('首選 ⛰ '),
      link('12 Plus', href),
      ...(first ? [text(' '), video, body] : [body, video]),
    ],
  }
  const tree: Root = { type: 'root', children: [paragraph] }
  rehypeRouteVideos()(tree)
  routeSummaryPlugin([source])()(tree)
  expect(paragraph.children).toMatchObject([
    text('首選 '),
    { tagName: 'a' },
    { tagName: 'a' },
    { tagName: 'route-summary', properties: { grade: '5.12c', length: '16m', area: '陽光牆' } },
    text('指力路線。注意落石。'),
  ])
})

it('只移除吻合的資料，不消掉不同難度與比較文字', () => {
  expect(stripRepeatedDetails('（墾丁 · 5.12c · 運攀 · 16m） 指力路線', details)).toBe('指力路線')
  expect(stripRepeatedDetails('，難度等級：5.13a，另一種爬法。', details)).toBe(
    '，難度等級：5.13a，另一種爬法。'
  )
  expect(stripRepeatedDetails(' (5.12c) 另有 5.13a 的走法', details)).toBe('另有 5.13a 的走法')
})

it.each(['上方架繩', 'toprope'])('上方架繩摘要保留推薦理由並移除重複類型 %s', (label) => {
  const route = { ...details, route_type: 'toprope' as const }
  const reason = '想練指力可以參考這條路線。'
  const body = stripRepeatedDetails(`（墾丁 · 5.12c · ${label} · 16m） ${reason}`, route)
  const { container } = render(<RouteSummary grade={route.grade} kind={route.route_type} />)
  expect(container.textContent).toBe('5.12c · 上方架繩')
  expect(body).toBe(reason)
})

it('保留警示，沒有資料的欄位不補猜測值', () => {
  const { container } = render(<RouteSummary grade="5.12c" kind="sport" closure="closed" />)
  expect(container.textContent).toBe('已封閉，不可攀登5.12c · 運攀')
})

it('內部來源沿用目前語系，無網址不顯示可點樣式，外部影片仍可開啟', () => {
  const { rerender, container } = render(<SourceCard source={source} />)
  expect(screen.getByRole('link')).toHaveAttribute('href', '/ja' + href)
  rerender(<SourceCard source={{ ...source, url: undefined }} />)
  expect(screen.queryByRole('link')).toBeNull()
  expect(container.querySelector('.cursor-pointer')).toBeNull()
  rerender(<SourceCard source={{ ...source, type: 'video', url: 'https://youtu.be/test' }} />)
  expect(screen.getByRole('link')).toHaveAttribute('href', 'https://youtu.be/test')
  rerender(<SourceCard source={{ ...source, title: '' }} />)
  expect(container).toBeEmptyDOMElement()
})
