import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { renderToString } from 'react-dom/server.node'
import { ChatClient } from '@/app/[locale]/chat/ChatClient'
import { expandChatUrl, takeExpandedDraft } from '@/lib/chat/expand'
import { ChatWidget } from '../ChatWidget'

const mockPool = ['試問']
const mockPush = jest.fn()
const mockAsk = jest.fn()
const mockMessages = jest.fn()
const mockSessions = jest.fn()
jest.mock('@/i18n/navigation', () => ({ Link: 'a', useRouter: () => ({ push: mockPush }) }))
jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}))
jest.mock('next-intl', () => ({
  useLocale: () => 'zh',
  useTranslations: () => Object.assign((key: string) => key, { raw: () => mockPool }),
}))
jest.mock('@/store/authStore', () => ({
  useAuthStore: (select: (s: { user: { id: string } }) => unknown) =>
    select({ user: { id: 'u1' } }),
}))
jest.mock('@/components/rank/RankBadge', () => ({ RankBadge: () => null }))
jest.mock('../ChatMessage', () => ({
  ChatMessage: ({ message }: { message: { content: string } }) => <p>{message.content}</p>,
}))
jest.mock('@/components/ai-elements/suggestion', () => ({
  Suggestions: 'div',
  Suggestion: ({ suggestion, onClick }: { suggestion: string; onClick: (q: string) => void }) => (
    <button type="button" onClick={() => onClick(suggestion)}>
      {suggestion}
    </button>
  ),
}))
jest.mock('@/lib/api/ai', () => ({
  getMyQuota: async () => null,
  getChatSessionsPage: () => mockSessions(),
  getChatMessages: (id: string) => mockMessages(id),
  createChatSession: async () => ({ id: 'created' }),
  askAI: async ({ query }: { query: string }) => mockAsk(query),
  askAIStream: async (
    { query }: { query: string },
    _token: unknown,
    done: (event: unknown) => void
  ) => done(mockAsk(query)),
}))

beforeEach(() => {
  jest.clearAllMocks()
  window.history.replaceState(null, '', '/')
  mockSessions.mockResolvedValue({
    sessions: [{ id: 's1', title: '舊對話', updated_at: 1 }],
    pagination: { total_pages: 1 },
  })
  mockMessages.mockResolvedValue([
    { id: 'a', role: 'assistant', content: '之前的回答', suggested_questions: ['再問'] },
  ])
  mockAsk.mockReturnValue({ answer: '這次的回答', sources: [], query_id: 'q1' })
})

it('全頁 SSR 與瀏覽器首次渲染的題目一致，掛載後才洗牌', async () => {
  window.history.replaceState(null, '', '/chat?new=1')
  mockPool.push('第二題', '第三題', '第四題')
  const random = jest.spyOn(Math, 'random').mockReturnValue(0)
  const container = document.createElement('div')
  document.body.appendChild(container)
  try {
    container.innerHTML = renderToString(<ChatClient />)
    expect(container).toHaveTextContent('試問第二題第三題')
    expect(container).not.toHaveTextContent('第四題')
    const onRecoverableError = jest.fn()
    render(<ChatClient />, { container, hydrate: true, onRecoverableError })
    await waitFor(() => expect(container).toHaveTextContent('第二題第三題第四題'))
    expect(onRecoverableError).not.toHaveBeenCalled()
  } finally {
    random.mockRestore()
    mockPool.length = 1
  }
})

it('小窗另開新對話後展開，全頁不載回舊串；草稿只在記憶體交接', async () => {
  render(<ChatWidget />)
  fireEvent.click(screen.getByRole('button', { name: 'openWidget' }))
  await screen.findByText('之前的回答')
  fireEvent.click(screen.getByRole('button', { name: 'newChat' }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'draft123' } })
  fireEvent.click(screen.getByRole('button', { name: 'expand' }))
  const url = mockPush.mock.calls[0][0]
  expect(url).not.toContain('draft123')
  expect(url).toContain('new=1')
  // layout 中的小窗會持續掛載

  window.history.replaceState(null, '', url)
  render(<ChatClient />)
  await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue('draft123'))
  expect(window.location.search).toBe('?new=1')
  expect(mockSessions).toHaveBeenCalledTimes(1)
  expect(mockMessages).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'openWidget' }))
  expect(
    screen
      .getAllByRole('textbox')
      .map((el) => (el as HTMLTextAreaElement).value)
      .sort()
  ).toEqual(['', 'draft123'])
})

it('同串再展開也刷新；開啟歷史時隱藏輸入框，返回保留草稿', async () => {
  window.history.replaceState(null, '', '/chat?session=s1')
  const page = render(<ChatClient />)
  await screen.findByText('之前的回答')
  mockMessages.mockResolvedValueOnce([
    { id: 'b', role: 'assistant', content: '新回答', suggested_questions: ['再問'] },
  ])
  window.history.replaceState(null, '', expandChatUrl('s1', 'u1', '草稿'))
  page.rerender(<ChatClient />)
  await screen.findByText('新回答')
  expect(mockMessages).toHaveBeenCalledTimes(2)
  expect(window.location.search).toBe('?session=s1')
  fireEvent.click(screen.getByRole('button', { name: 'history' }))
  await screen.findByText('舊對話')
  expect(screen.queryByRole('textbox')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'backToChat' }))
  expect(screen.getByRole('textbox')).toHaveValue('草稿')
})

it('兩種小窗建議都只送按鈕文字，不清除輸入中的草稿', async () => {
  render(<ChatWidget />)
  fireEvent.click(screen.getByRole('button', { name: 'openWidget' }))
  await screen.findByText('之前的回答')
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '未送出' } })
  fireEvent.click(screen.getByRole('button', { name: '再問' }))
  await screen.findByText('這次的回答')
  expect(mockAsk).toHaveBeenCalledWith('再問')
  expect(screen.getByRole('textbox')).toHaveValue('未送出')
  fireEvent.click(screen.getByRole('button', { name: 'newChat' }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '新草稿' } })
  fireEvent.click(screen.getByRole('button', { name: '試問' }))
  await screen.findByText('這次的回答')
  expect(mockAsk).toHaveBeenCalledWith('試問')
  expect(screen.getByRole('textbox')).toHaveValue('新草稿')
})

it('草稿不可跨帳號交接或重複讀取', () => {
  const id = new URL(expandChatUrl('s1', 'u1', 'draft'), window.location.href).searchParams.get(
    'expand'
  )!
  expect(takeExpandedDraft(id, 'u2')).toBe('')
  expect(takeExpandedDraft(id, 'u1')).toBe('')
})
