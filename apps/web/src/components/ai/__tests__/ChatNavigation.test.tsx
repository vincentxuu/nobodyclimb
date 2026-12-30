import { goalPreviewCardSchema } from '@nobodyclimb/schemas'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { renderToString } from 'react-dom/server.node'
import { ChatClient } from '@/app/[locale]/chat/ChatClient'
import MobileNav from '@/app/[locale]/profile/MobileNav'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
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
const mockDiscard = jest.fn()
const mockUndo = jest.fn()
const mockMessages = jest.fn()
const mockSessions = jest.fn()
jest.mock('@/i18n/navigation', () => ({
  Link: ({
    prefetch: _prefetch,
    scroll: _scroll,
    onNavigate,
    ...props
  }: React.ComponentProps<'a'> & {
    prefetch?: boolean
    scroll?: boolean
    onNavigate?: (event: { preventDefault: () => void }) => void
  }) => <a {...props} onClick={onNavigate ?? props.onClick} />,
  usePathname: () => window.location.pathname.replace(/^\/en(?=\/)/, ''),
  useRouter: () => ({ push: mockPush }),
}))
jest.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname,
  useRouter: () => ({ push: mockPush }),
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
  useQueryClient: () => ({ cancelQueries: jest.fn(), invalidateQueries: jest.fn() }),
}))
jest.mock('next/dynamic', () => () => ({ text }: { text: string }) => <span>{text}</span>)
jest.mock('@/components/ai-elements/suggestion', () => ({
  Suggestions: 'div',
  Suggestion: ({ suggestion, onClick }: { suggestion: string; onClick: (q: string) => void }) => (
    <button type="button" onClick={() => onClick(suggestion)}>
      {suggestion}
    </button>
  ),
}))
jest.mock('@/lib/api/ai', () => ({
  useSubmitFeedback: () => ({ mutate: jest.fn() }),
  getApiErrorStatus: (error: { response?: { status?: number } }) => error.response?.status,
  discardGoalDraft: (...args: unknown[]) => mockDiscard(...args),
  undoGoalDraft: (...args: unknown[]) => mockUndo(...args),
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

it.each(['true', 'false'])('手機導覽只在開啟聊天時預留入口空間，設定為 %s', (enabled) => {
  const previous = process.env.NEXT_PUBLIC_ENABLE_AI_CHAT
  try {
    process.env.NEXT_PUBLIC_ENABLE_AI_CHAT = enabled
    render(<MobileNav />)
    const nav = screen.getByRole('navigation')
    expect(nav).toHaveClass('h-16')
    expect(nav.classList.contains('pr-16')).toBe(enabled === 'true')
    expect(screen.getByText('navSettings')).toBeVisible()
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_ENABLE_AI_CHAT
    else process.env.NEXT_PUBLIC_ENABLE_AI_CHAT = previous
  }
})

it('從非預設語系進入個人頁及換頁後，只有目前的連結標示為所在頁', () => {
  const initial = window.location.href
  try {
    window.history.replaceState(null, '', '/en/profile/goals')
    const view = render(<MobileNav />)
    const current = () => screen.getByRole('link', { current: 'page' })
    expect(current()).toHaveAttribute('href', '/profile/goals')
    expect(current().tabIndex).toBe(0)
    expect(fireEvent.click(current())).toBe(false)
    expect(screen.getAllByRole('link')).toHaveLength(12)
    window.history.replaceState(null, '', '/en/profile/settings')
    view.rerender(<MobileNav />)
    expect(current()).toHaveAttribute('href', '/profile/settings')
  } finally {
    window.history.replaceState(null, '', initial)
  }
})

it('手機目前的目標頁籤被切掉時才水平捲動，縮小後仍可看到所在位置', () => {
  const initial = window.location.href
  const previous = global.ResizeObserver
  const disconnect = jest.fn()
  let resize = () => {}
  const bounds = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
  let left = 268
  let width = 326
  try {
    global.ResizeObserver = class {
      constructor(callback: () => void) {
        resize = callback
      }
      observe() {}
      unobserve() {}
      disconnect = disconnect
    } as unknown as typeof ResizeObserver
    bounds.mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('href') === '/profile/settings') return new DOMRect(235, 0, 48, 48)
      const active = this.getAttribute('aria-current') === 'page'
      return new DOMRect(active ? left : 0, 0, active ? 80 : width, 48)
    })
    window.history.replaceState(null, '', '/profile/goals')
    const view = render(<MobileNav />)
    const scroller = screen.getByRole('link', { current: 'page' }).parentElement!
    expect(scroller.scrollLeft).toBeGreaterThanOrEqual(22)
    const last = scroller.scrollLeft
    left = 182
    resize()
    expect(scroller.scrollLeft).toBe(last)
    width = 240
    resize()
    expect(scroller.scrollLeft).toBeGreaterThanOrEqual(last + 22)
    // Tab 到最後一項但尚未換頁，縮窄時要看得到焦點。
    screen.getByRole('link', { name: 'navSettings' }).focus()
    left = -540
    const beforeResize = scroller.scrollLeft
    width = 220
    resize()
    expect(scroller.scrollLeft).toBeGreaterThanOrEqual(beforeResize + 63)
    view.unmount()
    expect(disconnect).toHaveBeenCalled()
  } finally {
    bounds.mockRestore()
    global.ResizeObserver = previous
    window.history.replaceState(null, '', initial)
  }
})

it('個人頁小窗使用導覽右側的預留位置，離開個人頁恢復原位', () => {
  const initial = window.location.href
  try {
    window.history.replaceState(null, '', '/profile/consents')
    const view = render(<ChatWidget />)
    const launcher = () => screen.getByRole('button', { name: 'openWidget' })
    expect(launcher()).toHaveClass('bottom-2', 'right-2', 'size-12', 'md:bottom-6', 'md:size-14')
    window.history.replaceState(null, '', '/profile/goals')
    view.rerender(<ChatWidget />)
    expect(launcher()).toHaveClass('bottom-2', 'right-2', 'size-12')
    window.history.replaceState(null, '', '/chat')
    view.rerender(<ChatWidget />)
    expect(launcher()).toHaveClass('bottom-6', 'right-6', 'size-14')
    expect(launcher()).not.toHaveClass('bottom-2')
  } finally {
    window.history.replaceState(null, '', initial)
  }
})

it('攀爬紀錄彈窗將入口標記為背景時，隱藏浮鈕，關閉後仍能聊天', async () => {
  window.history.replaceState(null, '', '/profile/ascents')
  const renderPage = (open: boolean) => (
    <>
      <ChatWidget />
      <Dialog open={open}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>新增紀錄</DialogTitle>
        </DialogContent>
      </Dialog>
    </>
  )
  const view = render(renderPage(false))
  const launcher = screen.getByRole('button', { name: 'openWidget' })
  view.rerender(renderPage(true))
  await waitFor(() => expect(launcher).toHaveAttribute('aria-hidden', 'true'))
  expect(launcher).toHaveClass('aria-hidden:hidden')
  view.rerender(renderPage(false))
  await waitFor(() => expect(launcher).not.toHaveAttribute('aria-hidden'))
  fireEvent.click(launcher)
  expect(await screen.findByText('之前的回答')).toBeVisible()
  expect(screen.getByRole('dialog')).not.toHaveClass('aria-hidden:hidden')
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

function previewPair() {
  const expires_at = new Date(Date.now() + 60000).toISOString()
  return (['progress', 'achieve'] as const).map((action) => {
    const progress = action === 'progress'
    const goal_id = progress ? 'g1' : 'g2'
    return goalPreviewCardSchema.parse({
      id: action,
      operation_id: 'op-' + action,
      module: 'goals',
      approval_token: 'ticket-' + action,
      expires_at,
      goal_title: progress ? '私人進度' : '私人達成',
      payload: progress ? { action, goal_id, current_value: '5.11a' } : { action, goal_id },
      preview: {
        kind: action,
        target_id: goal_id,
        base_version: (progress ? 'a' : 'b').repeat(64),
        constraints_note: 'active_unchanged',
        rows: [
          {
            key: progress ? 'current_value' : 'status',
            from: progress ? '5.10a' : 'active',
            to: progress ? '5.11a' : 'achieved',
            reason: action,
            default: 'keep',
          },
        ],
      },
    })
  })
}

async function openPreviews(full = false) {
  mockAsk.mockReturnValue({
    answer: '請核對變更',
    query_id: 'q1',
    sources: [],
    drafts: previewPair(),
  })
  const view = render(full ? <ChatClient /> : <ChatWidget />)
  if (!full) fireEvent.click(screen.getByRole('button', { name: 'openWidget' }))
  await screen.findByText('之前的回答')
  fireEvent.click(screen.getByRole('button', { name: '再問' }))
  fireEvent.change(await screen.findByDisplayValue('5.11a'), { target: { value: '5.11b' } })
  expect(screen.getByText('drafts.preview.achieved')).toBeInTheDocument()
  return view
}

function previewButton(action: string, button: string) {
  return within(screen.getByRole('group', { name: 'drafts.action.' + action })).getByRole(
    'button',
    {
      name: 'drafts.' + button,
    }
  )
}

it.each([
  'progress',
  'achieve',
])('同一輪兩份預覽可以個別保留、確認 %s、放棄另一張再復原', async (action) => {
  await openPreviews()
  expect(mockConfirm).not.toHaveBeenCalled()
  expect(mockDiscard).not.toHaveBeenCalled()
  const other = action === 'progress' ? 'achieve' : 'progress'
  mockConfirm.mockResolvedValueOnce({
    goal_id: action === 'progress' ? 'g1' : 'g2',
    undo_token: 'undo-' + action,
  })
  fireEvent.click(previewButton(action, 'confirm'))
  await screen.findByRole('button', { name: 'drafts.undo' })
  expect(mockConfirm).toHaveBeenCalledWith(action, {
    approval_token: 'ticket-' + action,
    payload:
      action === 'progress'
        ? { action, goal_id: 'g1', current_value: '5.11b' }
        : { action, goal_id: 'g2' },
  })
  expect(previewButton(other, 'confirm')).toBeEnabled()
  if (other === 'progress') expect(screen.getByDisplayValue('5.11b')).toBeEnabled()
  await act(async () => {
    fireEvent.click(previewButton(other, 'discard'))
  })
  expect(mockDiscard).toHaveBeenCalledWith(other, 'ticket-' + other)
  await act(async () => {
    fireEvent.click(previewButton(action, 'undo'))
  })
  expect(mockUndo).toHaveBeenCalledWith(action, 'undo-' + action)
  expect(mockConfirm).toHaveBeenCalledTimes(1)
})

it.each([
  401, 403, 503,
])('小窗一張預覽確認收到 %i，只有無權時清除兩張卡、舊訊息與輸入', async (status) => {
  await openPreviews()
  fireEvent.change(screen.getByRole('textbox', { name: 'inputAria' }), {
    target: { value: '未送出' },
  })
  mockConfirm.mockRejectedValueOnce({ response: { status } })
  await act(async () => {
    fireEvent.click(previewButton('progress', 'confirm'))
  })
  expect(mockConfirm).toHaveBeenCalledTimes(1)
  if (status === 503) {
    expect(screen.getByDisplayValue('5.11b')).toBeEnabled()
    expect(previewButton('achieve', 'confirm')).toBeEnabled()
    expect(screen.getByText('請核對變更')).toBeInTheDocument()
    expect(screen.getByDisplayValue('未送出')).toBeInTheDocument()
    return
  }
  expect(screen.queryByText('之前的回答')).toBeNull()
  expect(screen.queryByText('請核對變更')).toBeNull()
  expect(screen.queryByDisplayValue('未送出')).toBeNull()
  expect(screen.queryAllByRole('group', { name: /^drafts\.action\./ })).toHaveLength(0)
  expect(screen.queryByRole('button', { name: 'drafts.confirm' })).toBeNull()
})

it('全頁放棄達成預覽收到 403，也清空同帳號小窗的輸入、歷史與復原票證', async () => {
  window.history.replaceState(null, '', '/chat?session=s1')
  await openPreviews(true)
  mockConfirm.mockResolvedValueOnce({ goal_id: 'g1', undo_token: 'undo-progress' })
  fireEvent.click(previewButton('progress', 'confirm'))
  await screen.findByRole('button', { name: 'drafts.undo' })
  render(<ChatWidget />)
  fireEvent.click(screen.getByRole('button', { name: 'openWidget' }))
  await waitFor(() => expect(screen.getAllByText('之前的回答')).toHaveLength(2))
  const inputs = screen.getAllByRole('textbox', { name: 'inputAria' })
  expect(inputs).toHaveLength(2)
  for (const input of inputs) fireEvent.change(input, { target: { value: '私人輸入' } })
  mockDiscard.mockRejectedValueOnce({ response: { status: 403 } })
  await act(async () => {
    fireEvent.click(previewButton('achieve', 'discard'))
  })
  expect(mockDiscard).toHaveBeenCalledWith('achieve', 'ticket-achieve')
  expect(screen.queryAllByText('之前的回答')).toHaveLength(0)
  expect(screen.queryAllByDisplayValue('私人輸入')).toHaveLength(0)
  expect(screen.queryByRole('button', { name: 'drafts.undo' })).toBeNull()
  expect(window.location.search).not.toContain('session=')
})

it('前帳號的草稿拒絕晚到時，不清除新帳號的歷史和輸入', async () => {
  const view = await openPreviews()
  let fail!: () => void
  mockConfirm.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = () => reject({ response: { status: 403 } })
      })
  )
  fireEvent.click(previewButton('progress', 'confirm'))
  mockUser = { id: 'u2' }
  mockMessages.mockResolvedValueOnce([{ id: 'b', role: 'assistant', content: '新帳號回答' }])
  view.rerender(<ChatWidget />)
  fireEvent.click(screen.getByRole('button', { name: 'openWidget' }))
  await screen.findByText('新帳號回答')
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '新帳號輸入' } })
  await act(async () => {
    fail()
  })
  expect(screen.getByText('新帳號回答')).toBeInTheDocument()
  expect(screen.getByDisplayValue('新帳號輸入')).toBeInTheDocument()
})

it('展開途中復原收到 401，不把同輪的另一張票證和未送出輸入交給全頁', async () => {
  await openPreviews()
  mockConfirm.mockResolvedValueOnce({ goal_id: 'g1', undo_token: 'undo-progress' })
  fireEvent.click(previewButton('progress', 'confirm'))
  const undo = await screen.findByRole('button', { name: 'drafts.undo' })
  fireEvent.change(screen.getByRole('textbox', { name: 'inputAria' }), {
    target: { value: '交接草稿' },
  })
  let fail!: () => void
  mockUndo.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = () => reject({ response: { status: 401 } })
      })
  )
  fireEvent.click(undo)
  fireEvent.click(screen.getByRole('button', { name: 'expand' }))
  const expansion = new URL(mockPush.mock.calls[0][0], location.href).searchParams.get('expand')!
  await act(async () => {
    fail()
  })
  expect(takeExpandedDraft(expansion, 'u1', 's1')).toBeUndefined()
})
