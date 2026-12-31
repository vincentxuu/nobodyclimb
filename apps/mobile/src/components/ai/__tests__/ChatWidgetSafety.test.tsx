import { goalPreviewCardSchema } from '@nobodyclimb/schemas'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { Linking } from 'react-native'
import { AIChatError } from '@/lib/ai/errors'
import { ChatWidget } from '../ChatWidget'

const mockClient = { cancelQueries: jest.fn(), invalidateQueries: jest.fn() }
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => mockClient }))

const aliceRequest = { params: { expected_user_id: 'alice' } }
let mockLoading = false
let mockOwner: string | null = 'alice'
const mockRun = jest.fn()
const mockDelete = jest.fn()
const mockPost = jest.fn()
const mockGet = jest.fn()
const mockRouter = { push: jest.fn() }
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }))
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign(
    (
      select: (state: {
        status: string
        isLoading: boolean
        user: { id: string } | null
      }) => unknown
    ) =>
      select({
        user: mockOwner ? { id: mockOwner } : null,
        status: 'signIn',
        isLoading: mockLoading,
      }),
    {
      getState: () => ({
        status: 'signIn',
        isLoading: mockLoading,
        user: mockOwner ? { id: mockOwner } : null,
      }),
    }
  ),
}))
jest.mock('@/lib/hooks/useAIAskStream', () => ({
  useAIAskStream: () => ({ isStreaming: false, run: mockRun, stop: jest.fn() }),
}))
jest.mock('@/lib/api', () => ({
  apiClient: {
    get: (...args: unknown[]) => mockGet(...args),
    delete: (...args: unknown[]) => mockDelete(...args),
    post: (...args: unknown[]) => mockPost(...args),
  },
}))

beforeEach(() => {
  mockClient.cancelQueries.mockClear()
  mockClient.invalidateQueries.mockClear()
  mockOwner = 'alice'
  mockLoading = false
  mockGet.mockReset().mockImplementation(async (url: string) => ({
    data: { data: url === '/ai/sessions' ? [] : null },
  }))
  mockPost.mockReset()
  mockRun.mockReset()
})

it.each([
  '切換',
  '登出',
  '卸載',
  '驗證中',
  '切換尚未重繪',
  '原帳號',
])('建立對話尚未回應時%s', async (mode) => {
  let finish!: () => void
  const creation = new Promise((resolve) => {
    finish = () => resolve({ data: { data: { id: 'alice-session' } } })
  })
  mockPost.mockReturnValue(creation)
  mockRun.mockResolvedValue({
    status: 'done',
    result: { answer: '測試', suggestedQuestions: [], sources: [], drafts: [] },
  })
  const view = render(<ChatWidget />)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
  })
  fireEvent.changeText(screen.getByPlaceholderText('輸入問題...'), 'Alice 的私人問題')
  await act(async () => {
    fireEvent.press(screen.getByLabelText('傳送問題'))
  })
  expect(mockPost).toHaveBeenCalled()
  expect(mockGet).toHaveBeenCalledWith('/ai/quota/me', aliceRequest)
  expect(mockGet).toHaveBeenCalledWith('/ai/sessions', aliceRequest)
  if (mode === '卸載') view.unmount()
  else if (mode === '驗證中') mockLoading = true
  else if (mode !== '原帳號') {
    mockOwner = mode === '登出' ? null : 'bob'
    if (mode !== '切換尚未重繪') view.rerender(<ChatWidget />)
  }
  await act(async () => {
    finish()
  })
  if (mode === '驗證中') expect(screen.getByText('登入狀態已變更，請重新確認後再試。')).toBeTruthy()
  if (mode !== '原帳號') expect(mockRun).not.toHaveBeenCalled()
  else {
    expect(mockPost).toHaveBeenCalledTimes(1)
    expect(mockRun).toHaveBeenCalledTimes(1)
    expect(mockRun.mock.calls[0][0]).toMatchObject({
      expected_user_id: 'alice',
      session_id: 'alice-session',
    })
  }
})

it('安全提醒只顯示一次，不提供重新生成，也不把這輪原文回傳模型', async () => {
  mockPost.mockResolvedValue({ data: { data: { id: 'conversation' } } })
  const result = { answer: '普通回答', sources: [], suggestedQuestions: [], drafts: [] }
  const safety = { level: 'info', message: '測試安全卡', links: [] }
  mockRun
    .mockResolvedValueOnce({ status: 'done', result })
    .mockResolvedValueOnce({
      status: 'done',
      result: { ...result, safety, answer: safety.message },
    })
    .mockResolvedValueOnce({ status: 'done', result })
  render(<ChatWidget />)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
  })
  async function submit(text: string) {
    fireEvent.changeText(screen.getByPlaceholderText('輸入問題...'), text)
    await act(async () => {
      fireEvent.press(screen.getByLabelText('傳送問題'))
    })
  }
  await submit('一般問題')
  await submit('敏感原文')
  expect(screen.getAllByText('測試安全卡')).toHaveLength(1)
  expect(screen.queryByText('重新生成')).toBeNull()
  await submit('下一個問題')
  expect(mockRun.mock.calls[2][0].chat_history).toEqual([
    { role: 'user', content: '一般問題' },
    { role: 'assistant', content: '普通回答' },
  ])
  expect(mockPost).toHaveBeenCalledTimes(1)
  expect(mockPost).toHaveBeenCalledWith('/ai/sessions', undefined, aliceRequest)
})

it('刪除失敗仍能看到原對話，重試成功後才移除', async () => {
  mockPost.mockResolvedValue({ data: { data: { id: 'alice-session' } } })
  mockRun.mockResolvedValue({
    status: 'done',
    result: { answer: '測試', suggestedQuestions: [], sources: [], drafts: [] },
  })
  mockDelete.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({})
  render(<ChatWidget />)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
  })
  fireEvent.changeText(screen.getByPlaceholderText('輸入問題...'), '私人問題')
  await act(async () => {
    fireEvent.press(screen.getByLabelText('傳送問題'))
  })
  const remove = async () => {
    fireEvent.press(screen.getByLabelText('刪除對話'))
    await act(async () => {
      fireEvent.press(screen.getByText('確定'))
    })
  }
  await remove()
  expect(screen.getByText('私人問題')).toBeTruthy()
  expect(screen.getByText(/無法確認對話是否已刪除/)).toBeTruthy()
  await remove()
  expect(mockDelete.mock.calls).toEqual([
    ['/ai/sessions/alice-session', aliceRequest],
    ['/ai/sessions/alice-session', aliceRequest],
  ])
  expect(screen.queryByText('私人問題')).toBeNull()
  expect(screen.queryByText(/無法確認對話是否已刪除/)).toBeNull()
})

it.each([
  '切換',
  '登出',
  '驗證中',
])('串流途中%s，畫面重繪前不再接收原帳號的片段與草稿', async (mode) => {
  let send!: (event: unknown) => void
  let finish!: () => void
  const drafts = [
    {
      id: 'alice-card',
      module: 'goals',
      operation_id: 'alice-op',
      approval_token: 'PRIVATE',
      expires_at: new Date(Date.now() + 60000).toISOString(),
      payload: { action: 'create', goal_type: 'grade', title: '私人草稿', target: '5.11a' },
    },
  ]
  mockPost.mockResolvedValue({ data: { data: { id: 'alice-session' } } })
  mockRun.mockImplementation(
    (_input, onChange) =>
      new Promise((resolve) => {
        send = onChange
        finish = () =>
          resolve({
            status: 'done',
            result: { answer: '私人回答', drafts, sources: [], suggestedQuestions: [] },
          })
      })
  )
  render(<ChatWidget />)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
  })
  fireEvent.changeText(screen.getByPlaceholderText('輸入問題...'), '建立目標')
  await act(async () => {
    fireEvent.press(screen.getByLabelText('傳送問題'))
  })
  if (mode === '驗證中') mockLoading = true
  else mockOwner = mode === '切換' ? 'bob' : null
  act(() => send({ text: '私人片段', tools: [], drafts }))
  const leaked = !!screen.queryByText('私人片段') || !!screen.queryByText('確認建立')
  await act(async () => {
    finish()
  })
  expect(leaked).toBe(false)
  expect(screen.queryByText('私人回答')).toBeNull()
  expect(screen.queryByText('確認建立')).toBeNull()
})

it.each(['清單', '訊息', '同帳號'])('自動載入對話期間檢查帳號 · %s', async (mode) => {
  let finish!: () => void
  const list = { data: { data: [{ id: 'alice-session', title: 'Alice' }] } }
  const history = {
    data: { data: [{ id: 'old', role: 'assistant', content: 'Alice 的上次回答' }] },
  }
  mockGet.mockImplementation(async (url: string) => {
    if (url === '/ai/sessions')
      return mode === '清單'
        ? new Promise((resolve) => {
            finish = () => resolve(list)
          })
        : list
    if (url.endsWith('/messages'))
      return new Promise((resolve) => {
        finish = () => resolve(history)
      })
    return { data: { data: null } }
  })
  const view = render(<ChatWidget />)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
  })
  if (mode !== '同帳號') mockOwner = 'bob'
  await act(async () => {
    finish()
  })
  if (mode === '清單')
    expect(mockGet.mock.calls.map(([url]) => url)).not.toContain(
      '/ai/sessions/alice-session/messages'
    )
  if (mode === '訊息') expect(screen.queryByText('Alice 的上次回答')).toBeNull()
  if (mode === '同帳號') {
    expect(mockGet).toHaveBeenCalledWith('/ai/sessions/alice-session/messages', aliceRequest)
    expect(screen.getByText('Alice 的上次回答')).toBeTruthy()
    mockLoading = true
    view.rerender(<ChatWidget />)
    expect(screen.queryByText('Alice 的上次回答')).toBeNull()
  }
})

it.each(['新增對話', '歷史對話'])('帳號已切換時舊畫面不能再發出%s請求', async (label) => {
  render(<ChatWidget />)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
  })
  mockGet.mockClear()
  mockOwner = 'bob'
  await act(async () => {
    fireEvent.press(screen.getByLabelText(label))
  })
  expect(mockPost).not.toHaveBeenCalled()
  expect(mockGet).not.toHaveBeenCalled()
})

it.each(['新增', '清單', '選取', '同帳號'])('手動操作對話後才收到延遲回應 · %s', async (mode) => {
  render(<ChatWidget />)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
  })
  let finish!: () => void
  const list = {
    data: { data: [{ id: 'old', title: '先前的對話', updated_at: new Date().toISOString() }] },
  }
  const saved = { data: { data: [{ id: 'answer', role: 'assistant', content: '私人歷史訊息' }] } }
  const deferred = new Promise((resolve) => {
    finish = () =>
      resolve(mode === '新增' ? { data: { data: { id: 'new' } } } : mode === '清單' ? list : saved)
  })
  mockGet.mockClear()
  mockPost.mockReturnValue(deferred)
  mockGet.mockImplementation(async (url: string) =>
    url === '/ai/sessions' && mode !== '清單' ? list : deferred
  )
  await act(async () => {
    fireEvent.press(screen.getByLabelText(mode === '新增' ? '新增對話' : '歷史對話'))
  })
  if (mode === '選取' || mode === '同帳號') {
    await act(async () => {
      fireEvent.press(screen.getByText('先前的對話'))
    })
    expect(mockGet).toHaveBeenCalledWith('/ai/sessions/old/messages', aliceRequest)
  } else if (mode === '新增')
    expect(mockPost).toHaveBeenCalledWith('/ai/sessions', undefined, aliceRequest)
  else expect(mockGet).toHaveBeenCalledWith('/ai/sessions', aliceRequest)
  if (mode !== '同帳號') mockOwner = 'bob'
  await act(async () => {
    finish()
  })
  if (mode === '新增') expect(mockGet).not.toHaveBeenCalled()
  if (mode === '清單') expect(screen.queryByText('先前的對話')).toBeNull()
  if (mode === '同帳號') expect(screen.getByText('私人歷史訊息')).toBeTruthy()
  else expect(screen.queryByText('私人歷史訊息')).toBeNull()
})

it.each(['stopped', 'error'])('中斷後清掉未交付草稿的進度 %s', async (status) => {
  mockPost.mockResolvedValue({ data: { data: { id: 's' } } })
  mockRun.mockImplementation(async (_input, onChange) => {
    onChange({
      text: '部分回答',
      tools: [
        { id: '1', tool: 'list_goals', status: 'done' },
        { id: '2', tool: 'draft_goal_change', status: 'executing' },
      ],
      drafts: [],
    })
    return { status, partialText: '部分回答', drafts: [], error: new Error('interrupted') }
  })
  render(<ChatWidget />)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
  })
  fireEvent.changeText(screen.getByPlaceholderText('輸入問題...'), '建立目標')
  await act(async () => {
    fireEvent.press(screen.getByLabelText('傳送問題'))
  })
  expect(screen.getByText('已查詢目標清單')).toBeTruthy()
  expect(screen.queryByText('正在建立目標變更草稿…')).toBeNull()
  expect(screen.queryByText('已建立目標變更草稿')).toBeNull()
})

it.each([
  '串流',
  '一般',
])('%s聊天只更新待確認清單，確認及復原後同步本人的正式目標', async (mode) => {
  const draft = {
    id: 'd1',
    module: 'goals',
    operation_id: 'op',
    approval_token: 'PRIVATE',
    payload: { action: 'create', goal_type: 'grade', title: '冬季計畫', target: '5.11a' },
    expires_at: new Date(Date.now() + 60000).toISOString(),
  }
  mockPost.mockResolvedValueOnce({ data: { data: { id: 's1' } } })
  mockRun.mockImplementationOnce(async (_request, update) => {
    if (mode === '串流') {
      const drafts = [draft]
      update({ text: '', tools: [], drafts })
      update({ text: '請', tools: [], drafts })
    }
    return {
      status: 'done',
      result: { answer: '請確認', sources: [], suggestedQuestions: [], drafts: [draft] },
    }
  })
  render(<ChatWidget />)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
  })
  fireEvent.changeText(screen.getByPlaceholderText('輸入問題...'), '建立冬季計畫')
  await act(async () => {
    fireEvent.press(screen.getByLabelText('傳送問題'))
  })
  expect(mockClient.invalidateQueries).toHaveBeenCalledWith({
    queryKey: ['goals', 'alice', 'pending'],
  })
  mockPost.mockResolvedValueOnce({
    data: { success: true, data: { goal_id: 'g', undo_token: 'undo' } },
  })
  await act(async () => {
    fireEvent.press(screen.getByText('確認建立'))
  })
  expect(mockClient.invalidateQueries).toHaveBeenLastCalledWith({ queryKey: ['goals', 'alice'] })
  mockPost.mockResolvedValueOnce({ data: { success: true, data: {} } })
  await act(async () => {
    fireEvent.press(screen.getByText('復原'))
  })
  expect(mockClient.invalidateQueries).toHaveBeenCalledTimes(3)
  expect(mockClient.invalidateQueries).toHaveBeenLastCalledWith({ queryKey: ['goals', 'alice'] })
  expect(JSON.stringify(mockClient.invalidateQueries.mock.calls)).not.toContain('PRIVATE')
})

async function askQuestion(text: string) {
  fireEvent.changeText(screen.getByPlaceholderText('輸入問題...'), text)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('傳送問題'))
  })
}
const normalAnswer = {
  status: 'done',
  result: { answer: '先前回答', sources: [], suggestedQuestions: [], drafts: [] },
}

function delayedResponse(value: unknown) {
  let finish!: () => void
  const pending = new Promise((resolve) => {
    finish = () => resolve(value)
  })
  return { pending, finish }
}

async function pressButton(label: string) {
  await act(async () => {
    fireEvent.press(screen.getByLabelText(label))
  })
}

const oldSessions = { data: { data: [{ id: 'old', title: '舊對話', updated_at: 1 }] } }
const oldMessages = {
  data: {
    data: [
      { id: '1', role: 'user', content: '舊問題' },
      { id: '2', role: 'assistant', content: '舊回答' },
    ],
  },
}

describe('聊天來源', () => {
  const route = {
    id: 'index-doc-4',
    type: 'route',
    title: '毛毛蟲',
    excerpt: '龍洞 · 鐘塔 · 5.7',
    url: '/crag/longdong/route/LD-CLOCKTOWER-468',
    score: 1,
  }
  const video = { ...route, id: 'clip', type: 'video', title: '影片', url: 'https://example.org/v' }

  beforeEach(() => {
    mockRouter.push.mockClear()
    jest.spyOn(Linking, 'openURL').mockClear().mockResolvedValue(undefined)
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  async function askWithSources(sources: unknown[]) {
    mockPost.mockResolvedValue({ data: { data: { id: 'current' } } })
    mockRun
      .mockResolvedValueOnce({ status: 'done', result: { ...normalAnswer.result, sources } })
      .mockResolvedValue(normalAnswer)
    render(<ChatWidget />)
    await pressButton('開啟攀岩助手')
    await askQuestion('岩區有哪些路線？')
  }

  it('可展開第四筆，依網址開啟路線並關閉浮層，回來沿用原對話', async () => {
    const first = [1, 2, 3].map((i) => ({ ...video, id: String(i), title: `影片${i}` }))
    await askWithSources([...first, route])
    expect(screen.getByText('影片3')).toBeTruthy()
    expect(screen.queryByText(route.title)).toBeNull()
    fireEvent.press(screen.getByText('顯示全部 4 筆來源'))
    expect(screen.getByText(route.title)).toBeTruthy()
    fireEvent.press(screen.getByText('收合來源'))
    expect(screen.queryByText(route.title)).toBeNull()
    fireEvent.press(screen.getByText('顯示全部 4 筆來源'))
    fireEvent.press(screen.getByText(route.title))
    expect(mockRouter.push).toHaveBeenCalledTimes(1)
    expect(mockRouter.push).toHaveBeenCalledWith(route.url)
    expect(Linking.openURL).not.toHaveBeenCalled()
    expect(screen.queryByPlaceholderText('輸入問題...')).toBeNull()
    await pressButton('開啟攀岩助手')
    expect(screen.getByText('先前回答')).toBeTruthy()
    await askQuestion('繼續')
    expect(mockPost).toHaveBeenCalledTimes(1)
    expect(mockRun.mock.calls[1][0].session_id).toBe('current')
  })

  it('帶小數點的路線編號在導覽時保留原值', async () => {
    const url = '/crag/longdong/route/LD-BACK-DOOR-100.1'
    await askWithSources([{ ...route, url }])
    fireEvent.press(screen.getByText(route.title))
    expect(mockRouter.push).toHaveBeenCalledWith(url)
    expect(Linking.openURL).not.toHaveBeenCalled()
  })

  it('歷史訊息的岩場來源走站內導覽', async () => {
    const crag = { ...route, type: 'crag', title: '岩場資料', url: '/crag/longdong' }
    mockGet.mockImplementation(async (url: string) => {
      if (url === '/ai/sessions') return oldSessions
      if (url.endsWith('/messages'))
        return { data: { data: [{ ...oldMessages.data.data[1], sources: [crag] }] } }
      return { data: { data: null } }
    })
    render(<ChatWidget />)
    await pressButton('開啟攀岩助手')
    fireEvent.press(screen.getByText(crag.title))
    expect(mockRouter.push).toHaveBeenCalledWith(crag.url)
    expect(Linking.openURL).not.toHaveBeenCalled()
    expect(screen.queryByPlaceholderText('輸入問題...')).toBeNull()
  })

  it.each(['https', 'http'])('外部影片使用系統開啟並保留浮層 · %s', async (protocol) => {
    const url = `${protocol}://example.org/v`
    await askWithSources([{ ...video, url }])
    fireEvent.press(screen.getByText(video.title))
    expect(Linking.openURL).toHaveBeenCalledTimes(1)
    expect(Linking.openURL).toHaveBeenCalledWith(url)
    expect(mockRouter.push).not.toHaveBeenCalled()
    expect(screen.getByPlaceholderText('輸入問題...')).toBeTruthy()
  })

  it('切換帳號尚未重繪時舊來源不會導頁或開啟外連', async () => {
    await askWithSources([route, video])
    mockOwner = 'bob'
    fireEvent.press(screen.getByText(route.title))
    fireEvent.press(screen.getByText(video.title))
    expect(mockRouter.push).not.toHaveBeenCalled()
    expect(Linking.openURL).not.toHaveBeenCalled()
  })

  it.each([
    undefined,
    '/crag/longdong/route/',
    '/crag/longdong/route/LD-BACK-DOOR-100.',
    '/crag/longdong/route/LD-BACK-DOOR-100..1',
    '/profile',
    'unknown:link',
    'https://',
  ])('無連結或不支援的來源只顯示文字 · %s', async (url) => {
    await askWithSources([{ ...route, url }])
    fireEvent.press(screen.getByText(route.title))
    expect(mockRouter.push).not.toHaveBeenCalled()
    expect(Linking.openURL).not.toHaveBeenCalled()
    expect(screen.getByPlaceholderText('輸入問題...')).toBeTruthy()
  })
})

it.each(['已載入', '延遲回應'])('新增對話不會帶入上次的問答或 session · %s', async (mode) => {
  const history = delayedResponse(oldMessages)
  const creation = delayedResponse({ data: { data: { id: 'new' } } })
  mockGet.mockImplementation(async (url: string) => {
    if (url === '/ai/sessions') return oldSessions
    if (url.endsWith('/messages')) return mode === '已載入' ? oldMessages : history.pending
    return { data: { data: null } }
  })
  mockPost.mockReturnValue(creation.pending)
  mockRun.mockResolvedValue(normalAnswer)
  render(<ChatWidget />)
  await pressButton('開啟攀岩助手')
  expect(mockGet).toHaveBeenCalledWith('/ai/sessions/old/messages', aliceRequest)
  if (mode === '已載入') expect(screen.getByText('舊回答')).toBeTruthy()
  await pressButton('新增對話')
  expect(screen.queryByText('舊回答')).toBeNull()
  await act(async () => creation.finish())
  await act(async () => history.finish())
  expect(screen.queryByText('舊回答')).toBeNull()
  await askQuestion('下一個問題')
  expect(mockRun.mock.calls[0][0].session_id).toBe('new')
  expect(mockRun.mock.calls[0][0].chat_history).toBeUndefined()
})

it.each([1, 2])('連按新增對話 %i 次，建立中送出問題也只建一次', async (times) => {
  const creation = delayedResponse({ data: { data: { id: 'first' } } })
  mockPost
    .mockReturnValueOnce(creation.pending)
    .mockResolvedValue({ data: { data: { id: 'second' } } })
  mockRun.mockResolvedValue(normalAnswer)
  render(<ChatWidget />)
  await pressButton('開啟攀岩助手')
  for (let i = 0; i < times; i++) await pressButton('新增對話')
  await askQuestion('第一個問題')
  expect(mockRun).not.toHaveBeenCalled()
  await act(async () => creation.finish())
  await askQuestion('第二個問題')
  expect(mockPost).toHaveBeenCalledTimes(1)
  expect(mockRun.mock.calls.map(([req]) => req.session_id)).toEqual(['first', 'first'])
})

it('連按新增時即使首個請求已完成，仍沿用未提問的空白對話', async () => {
  mockPost
    .mockResolvedValueOnce({ data: { data: { id: 'first' } } })
    .mockResolvedValueOnce({ data: { data: { id: 'second' } } })
  mockRun.mockResolvedValue(normalAnswer)
  render(<ChatWidget />)
  await pressButton('開啟攀岩助手')
  await pressButton('新增對話')
  await pressButton('新增對話')
  await askQuestion('第一個問題')
  expect(mockPost).toHaveBeenCalledTimes(1)
  expect(mockRun.mock.calls[0][0].session_id).toBe('first')
  await pressButton('新增對話')
  await askQuestion('另開一題')
  expect(mockPost).toHaveBeenCalledTimes(2)
  expect(mockRun.mock.calls[1][0].session_id).toBe('second')
  expect(mockRun.mock.calls[1][0].chat_history).toBeUndefined()
})

it('新增對話失敗後送出會重試建立，不沿用舊對話', async () => {
  mockPost
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ data: { data: { id: 'retry' } } })
  mockRun.mockResolvedValue(normalAnswer)
  render(<ChatWidget />)
  await pressButton('開啟攀岩助手')
  await pressButton('新增對話')
  await askQuestion('重試')
  expect(mockPost).toHaveBeenCalledTimes(2)
  expect(mockRun.mock.calls[0][0].session_id).toBe('retry')
})

it('新增對話後遲到的歷史清單不能蓋住新對話', async () => {
  render(<ChatWidget />)
  await pressButton('開啟攀岩助手')
  const history = delayedResponse(oldSessions)
  mockGet.mockReturnValueOnce(history.pending)
  mockPost.mockResolvedValue({ data: { data: { id: 'new' } } })
  await pressButton('歷史對話')
  await pressButton('新增對話')
  await act(async () => history.finish())
  expect(screen.queryByText('最近對話')).toBeNull()
  expect(screen.getByPlaceholderText('輸入問題...')).toBeTruthy()
})

it('建立期間選擇其他歷史對話，不再送出原問題或覆蓋選定對話', async () => {
  const creation = delayedResponse({ data: { data: { id: 'new' } } })
  mockPost.mockReturnValue(creation.pending)
  mockRun.mockResolvedValue(normalAnswer)
  render(<ChatWidget />)
  await pressButton('開啟攀岩助手')
  await pressButton('新增對話')
  await askQuestion('取消這題')
  mockGet.mockResolvedValueOnce(oldSessions).mockResolvedValueOnce(oldMessages)
  await pressButton('歷史對話')
  await act(async () => {
    fireEvent.press(screen.getByText('舊對話'))
  })
  expect(screen.getByText('舊回答')).toBeTruthy()
  await act(async () => creation.finish())
  expect(mockRun).not.toHaveBeenCalled()
  await askQuestion('繼續舊對話')
  expect(mockRun.mock.calls[0][0].session_id).toBe('old')
})

it.each(['返回', '選另一個'])('選取對話後%s，不套用先前較慢的回應', async (mode) => {
  render(<ChatWidget />)
  await pressButton('開啟攀岩助手')
  const history = delayedResponse(oldMessages)
  mockGet
    .mockResolvedValueOnce({
      data: { data: [...oldSessions.data.data, { id: 'other', title: '其他對話', updated_at: 2 }] },
    })
    .mockReturnValueOnce(history.pending)
    .mockResolvedValueOnce({
      data: { data: [{ id: '3', role: 'assistant', content: '其他回答' }] },
    })
  await pressButton('歷史對話')
  await act(async () => {
    fireEvent.press(screen.getByText('舊對話'))
  })
  if (mode === '返回') await pressButton('返回對話')
  else
    await act(async () => {
      fireEvent.press(screen.getByText('其他對話'))
    })
  await act(async () => history.finish())
  expect(screen.queryByText('舊回答')).toBeNull()
  if (mode === '選另一個') expect(screen.getByText('其他回答')).toBeTruthy()
})

async function openPreviousChat() {
  mockGet.mockImplementation(async (url: string) => {
    if (url === '/ai/sessions') return oldSessions
    if (url.endsWith('/messages')) return oldMessages
    return { data: { data: null } }
  })
  mockPost.mockResolvedValue({ data: { data: { id: 'new' } } })
  mockRun.mockResolvedValue(normalAnswer)
  render(<ChatWidget />)
  await pressButton('開啟攀岩助手')
  expect(screen.getByText('舊回答')).toBeTruthy()
}

it.each([
  '清單晚到',
  '訊息晚到',
  '訊息先到',
  '刪除失敗',
])('刪除原對話期間另開對話，防止歷史重現 · %s', async (mode) => {
  const deletion = delayedResponse({})
  mockDelete.mockImplementationOnce(async () => {
    await deletion.pending
    if (mode === '刪除失敗') throw new Error('offline')
  })
  await openPreviousChat()
  await pressButton('刪除對話')
  await pressText('確定')
  expect(mockDelete).toHaveBeenCalledWith('/ai/sessions/old', aliceRequest)
  await pressButton('新增對話')
  const history = delayedResponse(mode === '清單晚到' ? oldSessions : oldMessages)
  if (mode !== '清單晚到') await pressButton('歷史對話')
  mockGet.mockReturnValueOnce(history.pending)
  if (mode === '清單晚到') await pressButton('歷史對話')
  else await pressText('舊對話')
  if (mode === '訊息先到') await act(async () => history.finish())
  await act(async () => deletion.finish())
  if (mode !== '訊息先到') await act(async () => history.finish())
  if (mode === '刪除失敗') {
    expect(screen.getByText('舊回答')).toBeTruthy()
    await askQuestion('繼續聊')
    expect(mockRun.mock.calls[0][0].session_id).toBe('old')
    return
  }
  expect(screen.queryByText('舊對話')).toBeNull()
  expect(screen.queryByText('舊回答')).toBeNull()
  if (screen.queryByLabelText('返回對話')) await pressButton('返回對話')
  // 即使重新載入清單仍收到舊資料，已刪除的標題也不能再次出現。
  await pressButton('歷史對話')
  expect(screen.queryByText('舊對話')).toBeNull()
  await pressButton('返回對話')
  await askQuestion('新問題')
  expect(mockPost).toHaveBeenCalledTimes(1)
  expect(mockRun.mock.calls[0][0].session_id).toBe('new')
  expect(mockRun.mock.calls[0][0].chat_history).toBeUndefined()
})

it('目前對話已不存在時，重新送出不得將已刪除的問答帶到新對話', async () => {
  await openPreviousChat()
  mockRun.mockResolvedValueOnce({
    status: 'error',
    error: new AIChatError('session_not_found', { status: 404 }),
    partialText: '',
    drafts: [],
  })
  await askQuestion('送出時已被刪除')
  expect(screen.getByText('找不到這段對話，請重新送出問題。')).toBeTruthy()
  expect(screen.queryByText('舊回答')).toBeNull()
  await askQuestion('重新送出')
  expect(mockRun.mock.calls[1][0].session_id).toBe('new')
  expect(mockRun.mock.calls[1][0].chat_history).toBeUndefined()
})

it('新增對話後原串流遲來的 session_not_found 不會重設新對話', async () => {
  const stream = delayedResponse({
    status: 'error',
    error: new AIChatError('session_not_found'),
    partialText: '',
    drafts: [],
  })
  mockPost
    .mockResolvedValueOnce({ data: { data: { id: 'old' } } })
    .mockResolvedValueOnce({ data: { data: { id: 'new' } } })
  mockRun.mockReturnValueOnce(stream.pending).mockResolvedValueOnce(normalAnswer)
  render(<ChatWidget />)
  await pressButton('開啟攀岩助手')
  await askQuestion('舊問題')
  await pressButton('新增對話')
  await act(async () => stream.finish())
  await askQuestion('新問題')
  expect(mockPost).toHaveBeenCalledTimes(2)
  expect(mockRun.mock.calls[1][0].session_id).toBe('new')
  expect(mockRun.mock.calls[1][0].chat_history).toBeUndefined()
})

it.each([
  401,
  403,
  429,
  503,
  '斷線',
  '取消',
])('問答失敗 %s 僅在權限失效時移除對話與重送資料', async (status) => {
  mockPost
    .mockResolvedValueOnce({ data: { data: { id: 'private-session' } } })
    .mockResolvedValueOnce({ data: { data: { id: 'new' } } })
  const error =
    typeof status === 'number'
      ? new AIChatError(status === 429 ? 'rate_limited' : 'unknown', { status })
      : new Error('offline')
  mockRun
    .mockResolvedValueOnce(normalAnswer)
    .mockResolvedValueOnce({
      status: status === '取消' ? 'stopped' : 'error',
      partialText: '未完成內容',
      drafts: [],
      error,
    })
    .mockResolvedValueOnce(normalAnswer)
  render(<ChatWidget />)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
  })
  await askQuestion('私人問題')
  await askQuestion('其他問題')
  expect(mockRun).toHaveBeenCalledTimes(2)
  if (status === 401 || status === 403) {
    expect(screen.queryByText('私人問題')).toBeNull()
    expect(screen.queryByText('先前回答')).toBeNull()
    expect(screen.queryByText('未完成內容')).toBeNull()
    if (!screen.queryByPlaceholderText('輸入問題...'))
      await act(async () => {
        fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
      })
    await askQuestion('重新提問')
    expect(mockRun.mock.calls[2][0].session_id).toBe('new')
    expect(mockRun.mock.calls[2][0].chat_history).toBeUndefined()
  } else {
    expect(screen.getByText('私人問題')).toBeTruthy()
    expect(screen.getByText('先前回答')).toBeTruthy()
    expect(screen.getByText('未完成內容')).toBeTruthy()
    if (status === '取消') expect(screen.getByText('已停止生成')).toBeTruthy()
    if (status === 429) expect(screen.getByText('操作太頻繁了，請稍後再試。')).toBeTruthy()
  }
})

it('切帳號後先前的 403 不能清空新對話', async () => {
  let finish!: () => void
  mockPost.mockResolvedValue({ data: { data: { id: 'session' } } })
  mockRun
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () =>
          resolve({
            status: 'error',
            error: new AIChatError('unknown', { status: 403 }),
            partialText: '',
            drafts: [],
          })
      })
    )
    .mockResolvedValueOnce(normalAnswer)
  const view = render(<ChatWidget />)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
  })
  await askQuestion('私人問題')
  mockOwner = 'bob'
  view.rerender(<ChatWidget />)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
  })
  await askQuestion('新帳號')
  await act(async () => {
    finish()
  })
  expect(mockPost).toHaveBeenLastCalledWith('/ai/sessions', undefined, {
    params: { expected_user_id: 'bob' },
  })
  expect(mockGet).toHaveBeenCalledWith('/ai/quota/me', { params: { expected_user_id: 'bob' } })
  expect(screen.getByText('新帳號')).toBeTruthy()
  expect(screen.getByText('先前回答')).toBeTruthy()
})

it.each(['建立', '歷史', '刪除'])('%s對話被拒絕，不再保留私人內容', async (mode) => {
  const denied = { response: { status: 403 } }
  if (mode === '建立') mockPost.mockRejectedValueOnce(denied)
  else mockPost.mockResolvedValue({ data: { data: { id: 'private' } } })
  mockRun.mockResolvedValueOnce(normalAnswer)
  render(<ChatWidget />)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
  })
  await askQuestion('私人問題')
  if (mode === '歷史') {
    mockGet.mockRejectedValueOnce(denied)
    await act(async () => {
      fireEvent.press(screen.getByLabelText('歷史對話'))
    })
  } else if (mode === '刪除') {
    mockDelete.mockRejectedValueOnce(denied)
    fireEvent.press(screen.getByLabelText('刪除對話'))
    await act(async () => {
      fireEvent.press(screen.getByText('確定'))
    })
  } else expect(mockRun).not.toHaveBeenCalled()
  expect(screen.queryByText('私人問題')).toBeNull()
  expect(screen.queryByText('先前回答')).toBeNull()
})

it('額度受拒不等待清單，遲到的歷史不能恢復私人對話', async () => {
  let finish!: () => void
  mockGet.mockImplementation(async (url: string) => {
    if (url === '/ai/sessions')
      return new Promise((resolve) => {
        finish = () => resolve({ data: { data: [{ id: 'private' }] } })
      })
    if (url === '/ai/quota/me') throw { response: { status: 401 } }
    return { data: { data: [{ id: 'msg', role: 'assistant', content: '私人回答' }] } }
  })
  render(<ChatWidget />)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
  })
  expect(screen.queryByPlaceholderText('輸入問題...')).toBeNull()
  await act(async () => {
    finish()
  })
  expect(mockGet.mock.calls.map(([url]) => url)).not.toContain('/ai/sessions/private/messages')
  expect(screen.queryByText('私人回答')).toBeNull()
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

async function openPreviews() {
  mockPost.mockResolvedValueOnce({ data: { data: { id: 's1' } } })
  mockRun.mockResolvedValueOnce({
    status: 'done',
    result: { answer: '請核對變更', sources: [], suggestedQuestions: [], drafts: previewPair() },
  })
  const view = render(<ChatWidget />)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
  })
  await askQuestion('私人問題')
  fireEvent.changeText(screen.getByLabelText('新進度'), '5.11b')
  expect(screen.getByText('確認後：已達成')).toBeTruthy()
  return view
}

async function pressText(label: string) {
  await act(async () => {
    fireEvent.press(screen.getByText(label))
  })
}

it.each([
  'progress',
  'achieve',
])('同一輪兩份預覽可以個別保留、確認 %s、放棄另一張再復原', async (action) => {
  await openPreviews()
  expect(mockPost).toHaveBeenCalledTimes(1)
  const progress = action === 'progress'
  const other = progress ? 'achieve' : 'progress'
  mockPost.mockResolvedValueOnce({
    data: {
      success: true,
      data: { goal_id: progress ? 'g1' : 'g2', undo_token: 'undo-' + action },
    },
  })
  await pressText(progress ? '確認記錄' : '確認完成')
  expect(mockPost).toHaveBeenLastCalledWith('/goals/drafts/' + action + '/confirm', {
    approval_token: 'ticket-' + action,
    payload: progress
      ? { action, goal_id: 'g1', current_value: '5.11b' }
      : { action, goal_id: 'g2' },
  })
  expect(screen.getByText(progress ? '確認完成' : '確認記錄')).toBeTruthy()
  if (!progress) expect(screen.getByDisplayValue('5.11b')).toBeTruthy()
  mockPost.mockResolvedValue({ data: { success: true, data: {} } })
  await pressText('放棄')
  expect(mockPost).toHaveBeenLastCalledWith('/goals/drafts/' + other + '/discard', {
    approval_token: 'ticket-' + other,
  })
  await pressText('復原')
  expect(mockPost).toHaveBeenLastCalledWith('/goals/drafts/' + action + '/undo', {
    undo_token: 'undo-' + action,
  })
  expect(mockPost).toHaveBeenCalledTimes(4)
})

it.each([
  401, 403, 503,
])('一張預覽確認收到 %i，只有無權時清除兩張卡、訊息與輸入', async (status) => {
  await openPreviews()
  fireEvent.changeText(screen.getByPlaceholderText('輸入問題...'), '未送出')
  mockPost.mockRejectedValueOnce({ response: { status } })
  await pressText('確認記錄')
  expect(mockPost).toHaveBeenCalledTimes(2)
  if (status === 503) {
    expect(screen.getByDisplayValue('5.11b')).toBeTruthy()
    expect(screen.getByText('確認完成')).toBeTruthy()
    expect(screen.getByText('請核對變更')).toBeTruthy()
    expect(screen.getByDisplayValue('未送出')).toBeTruthy()
    return
  }
  expect(screen.queryByText('私人問題')).toBeNull()
  expect(screen.queryByText('請核對變更')).toBeNull()
  expect(screen.queryByText('確認完成')).toBeNull()
  expect(screen.queryByDisplayValue('未送出')).toBeNull()
  await act(async () => {
    fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
  })
  expect(screen.queryByText('確認完成')).toBeNull()
})

it('放棄達成預覽時核對結果收到 403，也清空已確認的進度和復原票證', async () => {
  await openPreviews()
  mockPost.mockResolvedValueOnce({
    data: { success: true, data: { goal_id: 'g1', undo_token: 'undo' } },
  })
  await pressText('確認記錄')
  expect(screen.getByText('復原')).toBeTruthy()
  mockPost.mockRejectedValueOnce(new Error('offline'))
  mockGet.mockRejectedValueOnce({ response: { status: 403 } })
  await pressText('放棄')
  expect(mockGet).toHaveBeenLastCalledWith('/goals/drafts/achieve/outcome', aliceRequest)
  expect(screen.queryByText('私人問題')).toBeNull()
  expect(screen.queryByText('復原')).toBeNull()
})

it('前帳號確認預覽的拒絕晚到時保留新帳號對話', async () => {
  const view = await openPreviews()
  let fail!: () => void
  mockPost.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = () => reject({ response: { status: 403 } })
      })
  )
  fireEvent.press(screen.getByText('確認記錄'))
  mockOwner = 'bob'
  view.rerender(<ChatWidget />)
  mockPost.mockResolvedValueOnce({ data: { data: { id: 'bob-session' } } })
  mockRun.mockResolvedValueOnce(normalAnswer)
  await act(async () => {
    fireEvent.press(screen.getByLabelText('開啟攀岩助手'))
  })
  await askQuestion('新帳號問題')
  await act(async () => {
    fail()
  })
  expect(screen.getByText('新帳號問題')).toBeTruthy()
  expect(screen.queryByText('請核對變更')).toBeNull()
})
