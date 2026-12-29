import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { ChatWidget } from '../ChatWidget'

let mockLoading = false
let mockOwner: string | null = 'alice'
const mockRun = jest.fn()
const mockDelete = jest.fn()
const mockPost = jest.fn()
const mockGet = jest.fn()
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }))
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
    get: (url: string) => mockGet(url),
    delete: (...args: unknown[]) => mockDelete(...args),
    post: (...args: unknown[]) => mockPost(...args),
  },
}))

beforeEach(() => {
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
  expect(mockPost).toHaveBeenCalledWith('/ai/sessions')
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
    ['/ai/sessions/alice-session'],
    ['/ai/sessions/alice-session'],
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
    expect(mockGet).not.toHaveBeenCalledWith('/ai/sessions/alice-session/messages')
  if (mode === '訊息') expect(screen.queryByText('Alice 的上次回答')).toBeNull()
  if (mode === '同帳號') {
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
    expect(mockGet).toHaveBeenCalledWith('/ai/sessions/old/messages')
  } else if (mode === '新增') expect(mockPost).toHaveBeenCalledWith('/ai/sessions')
  else expect(mockGet).toHaveBeenCalledWith('/ai/sessions')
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
