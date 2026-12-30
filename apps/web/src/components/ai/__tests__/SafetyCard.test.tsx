import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { ChatClient } from '@/app/[locale]/chat/ChatClient'
import { ChatMessage } from '../ChatMessage'
import { ChatWidget } from '../ChatWidget'
import { SafetyCard } from '../SafetyCard'

jest.mock('next-intl', () => ({
  useLocale: () => 'zh',
  useTranslations: () => Object.assign((key: string) => key, { raw: () => [] }),
}))
jest.mock('@/i18n/navigation', () => ({
  Link: 'a',
  usePathname: () => window.location.pathname,
  useRouter: () => ({ push: jest.fn() }),
}))
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('new=1') }))
jest.mock('@/components/rank/RankBadge', () => ({ RankBadge: () => null }))
jest.mock('@/components/ai-elements/suggestion', () => ({
  Suggestions: 'div',
  Suggestion: () => null,
}))
jest.mock('@/store/authStore', () => {
  const getState = () => {
    const user = { id: 'alice' }
    return { user, status: user ? 'signIn' : 'signOut', isLoading: false }
  }
  return {
    useAuthStore: Object.assign(
      (select: (s: ReturnType<typeof getState>) => unknown) => select(getState()),
      { getState }
    ),
  }
})

const mockResponse = () => ({
  query_id: '',
  safety: notice,
  answer: notice.message,
  sources: [],
  quota_remaining: -1,
})
jest.mock('@/lib/api/ai', () => ({
  useSubmitFeedback: () => ({ mutate: jest.fn() }),
  getChatSessionsPage: async () => ({ sessions: [], pagination: { total_pages: 0 } }),
  getMyQuota: async () => null,
  createChatSession: async () => ({ id: 'new' }),
  askAI: async () => mockResponse(),
  askAIStream: async (_: unknown, _token: unknown, done: (e: unknown) => void) =>
    done(mockResponse()),
}))
jest.mock('../goal-draft-cards', () => ({ GoalDraftCards: () => <p>PRIVATE</p> }))

const notice = {
  level: 'emergency' as const,
  message: '固定訊息',
  links: [{ label: '求助', href: 'tel:119' }],
}
it('小窗和全頁共用訊息只顯示安全卡，不提供重生、草稿或回饋', () => {
  render(
    <ChatMessage
      isLast
      onRegenerate={jest.fn()}
      message={{
        id: '1',
        role: 'assistant',
        content: 'PRIVATE',
        queryId: '1',
        safety: notice,
        drafts: [{} as never],
      }}
    />
  )
  expect(screen.getByRole('alert', { name: 'safety.emergency' })).toHaveTextContent('固定訊息')
  expect(screen.getByRole('link', { name: '求助' })).toHaveAttribute('href', 'tel:119')
  expect(screen.queryByText('PRIVATE')).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
})
it.each(['https://evil.test', 'javascript:alert(1)', 'tel:123'])('拒絕未核准的 %s', (href) => {
  render(<SafetyCard notice={{ ...notice, links: [{ label: '連結', href }] }} />)
  expect(screen.getByRole('alert')).toHaveTextContent('unavailable')
  expect(screen.queryByRole('link')).toBeNull()
})
it('純文字顯示，Markdown 不產生連結', () => {
  render(<SafetyCard notice={{ level: 'info', message: '[測試](https://evil.test)', links: [] }} />)
  expect(screen.getByRole('status')).toHaveTextContent('[測試](https://evil.test)')
  expect(screen.queryByRole('link')).toBeNull()
})

it.each(['widget', 'chat'])('%s 實際聊天入口顯示一次安全卡', async (entry) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  render(
    <QueryClientProvider client={client}>
      {entry === 'widget' ? <ChatWidget /> : <ChatClient />}
    </QueryClientProvider>
  )
  if (entry === 'widget') fireEvent.click(screen.getByRole('button', { name: 'openWidget' }))
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: 'PRIVATE' } })
  fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' })
  expect(await screen.findByRole('alert', { name: 'safety.emergency' })).toHaveTextContent(
    '固定訊息'
  )
  expect(screen.getAllByText('固定訊息')).toHaveLength(1)
  expect(screen.queryByRole('button', { name: 'regenerateAria' })).toBeNull()
})
