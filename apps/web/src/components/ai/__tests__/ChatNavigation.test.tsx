import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { renderToString } from 'react-dom/server.node'
import { ChatClient } from '@/app/[locale]/chat/ChatClient'
import {
  clearExpansionOnAccountChange,
  expandChatUrl,
  restoreExpandedCards,
  takeExpandedDraft,
} from '@/lib/chat/expand'
import type { ChatMessageData } from '@/lib/chat/messages'
import { ChatWidget } from '../ChatWidget'

let mockUser: { id: string } | null = { id: 'u1' }
const mockPool = ['試問']
const mockPush = jest.fn()
const mockAsk = jest.fn()
const mockConfirm = jest.fn()
const mockMessages = jest.fn()
const mockSessions = jest.fn()
jest.mock('@/i18n/navigation', () => ({
  Link: 'a',
  usePathname: () => window.location.pathname,
  useRouter: () => ({ push: mockPush }),
}))
jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}))
jest.mock('next-intl', () => ({
  useLocale: () => 'zh',
  useTranslations: () => Object.assign((key: string) => key, { raw: () => mockPool }),
}))
jest.mock('@/store/authStore', () => {
  const getState = () => {
    const user = mockUser
    return { user, status: user ? 'signIn' : 'signOut', isLoading: false }
  }
  return {
    useAuthStore: Object.assign(
      (select: (s: ReturnType<typeof getState>) => unknown) => select(getState()),
      { getState }
    ),
  }
})

jest.mock('@/components/rank/RankBadge', () => ({ RankBadge: () => null }))
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}))
jest.mock('../ChatMessage', () => {
  const { GoalDraftCards } = jest.requireActual('../goal-draft-cards')
  return {
    ChatMessage: ({ message }: { message: ChatMessageData }) => (
      <>
        <p>{message.content}</p>
        {message.drafts && <GoalDraftCards drafts={message.drafts} />}
      </>
    ),
  }
})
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
  confirmGoalDraft: (...args: unknown[]) => mockConfirm(...args),
  getChatSessionsPage: () => mockSessions(),
  getChatMessages: (id: string) => mockMessages(id),
  createChatSession: async () => ({ id: 'created' }),
  askAI: async ({ query }: { query: string }) => mockAsk(query),
  askAIStream: async (
    { query }: { query: string },
    _token: unknown,
    done: (event: unknown) => void,
    _error: unknown,
    _signal: unknown,
    _progress: unknown,
    _reset: unknown,
    onDraft: (draft: unknown) => void
  ) => {
    const { drafts, ...response } = mockAsk(query)
    drafts?.forEach(onDraft)
    done(response)
  },
}))

it('個人頁小窗避開手機底部導覽，離開個人頁恢復原位', () => {
  const initial = window.location.href
  try {
    window.history.replaceState(null, '', '/profile/consents')
    const view = render(<ChatWidget />)
    const launcher = () => screen.getByRole('button', { name: 'openWidget' })
    expect(launcher()).toHaveClass('bottom-20', 'md:bottom-6')
    window.history.replaceState(null, '', '/profile/goals')
    view.rerender(<ChatWidget />)
    expect(launcher()).toHaveClass('bottom-20')
    window.history.replaceState(null, '', '/chat')
    view.rerender(<ChatWidget />)
    expect(launcher()).toHaveClass('bottom-6')
    expect(launcher()).not.toHaveClass('bottom-20')
  } finally {
    window.history.replaceState(null, '', initial)
  }
})

beforeEach(() => {
  mockUser = { id: 'u1' }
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
  await screen.findByRole('button', { name: 'expand' })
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
  expect(takeExpandedDraft(id, 'u2', 's1')).toBeUndefined()
  expect(takeExpandedDraft(id, 'u1', 's1')).toBeUndefined()
})

it('小窗編輯後展開保留草稿卡，重新開啟同一連結不會取回票證', async () => {
  const draft = {
    id: 'd1',
    operation_id: 'op1',
    module: 'goals',
    approval_token: 'private-ticket',
    payload: { action: 'create', goal_type: 'grade', title: '難度', target: '5.12a' },
    expires_at: new Date(Date.now() + 60000).toISOString(),
  }
  mockAsk.mockReturnValue({ answer: '請確認', query_id: 'q1', sources: [], drafts: [draft] })
  render(<ChatWidget />)
  fireEvent.click(screen.getByRole('button', { name: 'openWidget' }))
  await screen.findByText('之前的回答')
  fireEvent.click(screen.getByRole('button', { name: '再問' }))
  fireEvent.change(await screen.findByDisplayValue('5.12a'), { target: { value: '5.12b' } })
  fireEvent.click(screen.getByRole('button', { name: 'expand' }))
  const url = mockPush.mock.calls[0][0]
  expect(url).not.toContain('private-ticket')
  expect(url).not.toContain('5.12b')
  mockMessages.mockResolvedValue([
    { id: 'stored', role: 'assistant', content: '請確認', query_id: 'q1' },
  ])
  window.history.replaceState(null, '', url)
  const page = render(<ChatClient />)
  expect(await screen.findByDisplayValue('5.12b')).toBeEnabled()
  mockConfirm.mockResolvedValue({ goal_id: 'g1', undo_token: 'private-undo' })
  fireEvent.click(screen.getByRole('button', { name: 'drafts.confirm' }))
  await screen.findByRole('button', { name: 'drafts.undo' })
  expect(mockConfirm).toHaveBeenCalledWith('d1', {
    approval_token: 'private-ticket',
    payload: { ...draft.payload, target: '5.12b' },
  })
  page.unmount()
  window.history.replaceState(null, '', url)
  render(<ChatClient />)
  await screen.findByText('請確認')
  expect(screen.queryByDisplayValue('5.12b')).toBeNull()
})

it('不同對話、切換帳號後返回皆不可取得原交接', () => {
  const expand = () =>
    new URL(expandChatUrl('s1', 'u1', '秘密'), location.href).searchParams.get('expand')!
  expect(takeExpandedDraft(expand(), 'u1', 's2')).toBeUndefined()
  const id = expand()
  clearExpansionOnAccountChange('u2')
  expect(takeExpandedDraft(id, 'u1', 's1')).toBeUndefined()
})

it('只附加於唯一、已完成、同一 queryId 的回答', () => {
  const answer: ChatMessageData = { id: 'a', role: 'assistant', content: '確認', queryId: 'q1' }
  const cards = new Map([['q1', []]])
  const history: ChatMessageData[] = [answer, { ...answer, id: 'b' }, { ...answer, queryId: 'q2' }]
  expect(restoreExpandedCards(history, cards)).toStrictEqual(history)
  for (const msg of [
    { ...answer, status: 'stopped' },
    { ...answer, role: 'user' },
  ] as const) {
    expect(restoreExpandedCards([msg], cards)).toStrictEqual([msg])
  }
})

it.each([false, true])('歷史載入中切換帳號不顯示前一人的標題，經過登出 %s', async (logout) => {
  const view = render(<ChatWidget />)
  fireEvent.click(screen.getByRole('button', { name: 'openWidget' }))
  await screen.findByText('之前的回答')
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'A 未送出的內容' } })
  let release!: () => void
  mockSessions.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () =>
          resolve({
            sessions: [{ id: 'a', title: 'A 私人歷史', updated_at: 1 }],
            pagination: { total_pages: 3 },
          })
      })
  )
  fireEvent.click(screen.getByRole('button', { name: 'history' }))
  expect(release).toBeDefined()
  if (logout) {
    mockUser = null
    view.rerender(<ChatWidget />)
  }
  mockSessions.mockResolvedValue({
    sessions: [{ id: 'b', title: 'B 的歷史', updated_at: 1 }],
    pagination: { total_pages: 1 },
  })
  mockMessages.mockResolvedValue([{ id: 'b1', role: 'assistant', content: 'B 的回答' }])
  mockUser = { id: 'u2' }
  view.rerender(<ChatWidget />)
  await act(async () => {
    release()
  })
  expect(screen.queryByText('A 私人歷史')).toBeNull()
  expect(screen.queryByText('之前的回答')).toBeNull()
  expect(screen.queryByDisplayValue('A 未送出的內容')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'openWidget' }))
  await screen.findByText('B 的回答')
  fireEvent.click(screen.getByRole('button', { name: 'history' }))
  await screen.findByText('B 的歷史')
  expect(screen.queryByText('A 私人歷史')).toBeNull()
})
