import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import AscentsPage from '@/app/[locale]/profile/ascents/page'
import { RouteAscentsSection } from '@/components/crag/RouteAscentsSection'
import apiClient from '@/lib/api/client'
import { useAscents } from '@/lib/hooks/useAscents'

jest.mock('@/lib/hooks', () => ({ useAuth: () => ({ ...mockAuth(), isSignedIn: !!mockUser }) }))
jest.mock('@/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}))
jest.mock('@/components/ascent', () => ({
  AscentCard: jest.requireActual('@/components/ascent/AscentCard').AscentCard,
  AscentForm: (props: Parameters<typeof MockCreateForm>[0]) => <MockCreateForm {...props} />,
}))
let mockUser: string | null
let mockLoading = false
function mockAuth() {
  return { status: mockUser ? 'signIn' : 'signOut', user: { id: mockUser }, isLoading: mockLoading }
}
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign((select: (s: unknown) => unknown) => select(mockAuth()), {
    getState: () => mockAuth(),
  }),
}))
jest.mock('@/lib/api/client', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
}))
jest.mock('@/components/profile/layout/ProfilePageLayout', () => ({
  __esModule: true,
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))
jest.mock('@/components/profile/ProfilePageTitle', () => ({
  __esModule: true,
  default: ({ action }: { action: ReactNode }) => <>{action}</>,
}))
jest.mock('@/components/ascent/AscentCard', () => ({
  AscentCard: ({ ascent }: { ascent: { notes: string } }) => <span>{ascent.notes}</span>,
}))
function MockCreateForm({
  open,
  onSubmit,
}: {
  open: boolean
  onSubmit: (data: unknown) => Promise<unknown>
}) {
  if (!open) return null
  return (
    <>
      <input aria-label="攀登筆記" />
      <button
        type="button"
        onClick={() =>
          void onSubmit({ route_id: 'r', ascent_type: 'redpoint', ascent_date: '2026-01-01' }).then(
            mockSaved,
            mockRejected
          )
        }
      >
        送出紀錄
      </button>
    </>
  )
}
jest.mock('@/components/ascent/CreateAscentDialog', () => ({
  CreateAscentDialog: (props: Parameters<typeof MockCreateForm>[0]) => (
    <MockCreateForm {...props} />
  ),
}))
jest.mock('@/components/ascent/AscentForm', () => ({
  AscentForm: ({ initialData }: { initialData: { notes: string } }) => (
    <div>edit-{initialData.notes}</div>
  ),
}))
jest.mock('@/components/ui/confirm-dialog', () => ({
  ConfirmDialog: ({
    isOpen,
    message,
    onConfirm,
  }: {
    isOpen: boolean
    message: string
    onConfirm: () => void
  }) =>
    isOpen ? (
      <button type="button" onClick={onConfirm}>
        delete-{message}
      </button>
    ) : null,
}))
const mockToast = jest.fn()
const mockSaved = jest.fn()
const mockRejected = jest.fn()
jest.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: mockToast }) }))
const get = jest.mocked(apiClient.get)
function publicAscent(id: string) {
  return {
    id,
    is_public: true,
    ascent_type: 'redpoint',
    ascent_date: '2026-01-01',
    notes: 'public-' + id,
  }
}
function mountRoute() {
  const client = new QueryClient()
  const view = () => (
    <QueryClientProvider client={client}>
      <RouteAscentsSection routeId="r" routeName="route" />
    </QueryClientProvider>
  )
  const { rerender } = render(view())
  return (user: string | null) => {
    mockUser = user
    rerender(view())
  }
}
function result(path: string, id: string | null) {
  return {
    data: {
      success: true,
      data: path.includes('/stats')
        ? { highest_grades: { sport: 'grade-' + id } }
        : [{ id, user_id: id, route_name: 'route-' + id, notes: 'note-' + id }],
    },
  }
}
beforeEach(() => {
  jest.clearAllMocks()
  mockUser = 'alice'
  mockLoading = false
  get.mockImplementation(async (path) => result(path, mockUser))
})
afterEach(() => {
  onlineManager.setOnline(true)
})
function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: 300000, retry: false } },
  })
  const view = () => (
    <QueryClientProvider client={client}>
      <AscentsPage />
    </QueryClientProvider>
  )
  const { rerender } = render(view())
  return (user: string | null) => {
    mockUser = user
    rerender(view())
  }
}
async function actions() {
  const note = await screen.findByText('note-alice')
  return within(note.parentElement!).getAllByRole('button')
}
it.each([0, 1])('切換帳號清除前一人的列表、統計與開啟的操作 %i', async (index) => {
  const change = mount()
  fireEvent.click((await actions())[index])
  expect(screen.getByText(index ? /delete-/ : /edit-note-alice/)).toBeInTheDocument()
  expect(screen.getByText('grade-alice')).toBeInTheDocument()
  change('bob')
  expect(screen.queryAllByText(/alice/)).toHaveLength(0)
  expect(await screen.findByText('note-bob')).toBeInTheDocument()
  expect(screen.getByText('grade-bob')).toBeInTheDocument()
  expect(get).toHaveBeenCalledTimes(4)
  for (const [, config] of get.mock.calls.slice(2))
    expect(config?.params).toMatchObject({ expected_user_id: 'bob' })
})
it('登入確認中與登出時不讀取私人資料', async () => {
  mockLoading = true
  const change = mount()
  expect(get).not.toHaveBeenCalled()
  mockLoading = false
  change('alice')
  await actions()
  change(null)
  expect(screen.queryAllByText(/alice/)).toHaveLength(0)
  expect(get).toHaveBeenCalledTimes(2)
})
it('舊 API 無法套用帳號隱私設定時保留錯誤，不改用預設公開的新增路徑', async () => {
  const error = Object.assign(new Error('Not Found'), { response: { status: 404 } })
  jest.mocked(apiClient.post).mockRejectedValueOnce(error)
  const { result } = renderHook(() => useAscents('alice'))
  const body = { route_id: 'r', ascent_type: 'redpoint', ascent_date: '2026-01-01' } as const
  await act(async () => {
    await expect(result.current.createAscent(body)).rejects.toBe(error)
  })
  expect(apiClient.post).toHaveBeenCalledTimes(1)
  expect(apiClient.post).toHaveBeenCalledWith(
    '/ascents/with-privacy',
    { ...body, operation_id: expect.stringMatching(/^nc1_\d{13}_[a-zA-Z0-9]{24}$/) },
    {
      params: { expected_user_id: 'alice' },
    }
  )
})
it('離線刪除不在換帳號後重送', async () => {
  const change = mount()
  fireEvent.click((await actions())[1])
  onlineManager.setOnline(false)
  fireEvent.click(screen.getByText(/delete-/))
  await act(async () => {})
  change('bob')
  act(() => onlineManager.setOnline(true))
  expect(await screen.findByText('note-bob')).toBeInTheDocument()
  expect(apiClient.delete).not.toHaveBeenCalled()
})
it('晚到的前一人資料不覆蓋新登入的列表或統計', async () => {
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  get.mockImplementation(async (path) => {
    const id = mockUser
    if (id === 'alice') await pending
    return result(path, id)
  })
  const change = mount()
  expect(get).toHaveBeenCalledTimes(2)
  change('bob')
  expect(await screen.findByText('note-bob')).toBeInTheDocument()
  await act(async () => {
    release()
    await pending
  })
  expect(screen.getByText('grade-bob')).toBeInTheDocument()
  expect(screen.queryAllByText(/alice/)).toHaveLength(0)
})
it('本人可刪除，請求附帶發起帳號並重讀該帳號的列表與統計', async () => {
  mount()
  fireEvent.click((await actions())[1])
  fireEvent.click(screen.getByText(/delete-/))
  await waitFor(() => expect(get).toHaveBeenCalledTimes(4))
  expect(apiClient.delete).toHaveBeenCalledWith('/ascents/alice', {
    params: { expected_user_id: 'alice' },
  })
})

it('從公開路線開啟的私人表單也隨帳號重設，訪客仍能看路線', async () => {
  get.mockImplementation(async () => ({ data: { data: [] } }))
  const change = mountRoute()
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
  fireEvent.click(screen.getByText('記錄攀爬'))
  fireEvent.change(screen.getByLabelText('攀登筆記'), { target: { value: 'private-alice' } })
  change('bob')
  expect(screen.queryByLabelText('攀登筆記')).not.toBeInTheDocument()
  fireEvent.click(screen.getByText('記錄攀爬'))
  expect(screen.getByLabelText('攀登筆記')).toHaveValue('')
  change(null)
  await waitFor(() => expect(get).toHaveBeenCalledTimes(6))
  expect(screen.queryByLabelText('攀登筆記')).not.toBeInTheDocument()
  expect(screen.queryByText('記錄攀爬')).not.toBeInTheDocument()
})
it('拒收不屬於登入者的列表與近期攀登', async () => {
  get.mockImplementation(async (path) =>
    path.includes('/stats')
      ? {
          data: {
            data: { recent_ascents: [{ user_id: 'bob' }], highest_grades: { sport: 'grade-bob' } },
          },
        }
      : result(path, 'bob')
  )
  mount()
  await screen.findByText('尚無攀爬紀錄')
  expect(screen.queryAllByText(/bob/)).toHaveLength(0)
})

it.each([true, false])('路線頁儲存後統計更新失敗，維持成功及原公開設定（%s）', async (isPublic) => {
  get.mockResolvedValue({ data: { data: [] } })
  mountRoute()
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
  get.mockRejectedValueOnce(new Error('統計暫時無法使用'))
  jest.mocked(apiClient.post).mockResolvedValueOnce({
    data: { data: { ...publicAscent('new'), is_public: isPublic } },
  })
  fireEvent.click(screen.getByText('記錄攀爬'))
  fireEvent.click(screen.getByText('送出紀錄'))
  await waitFor(() => expect(mockSaved).toHaveBeenCalledTimes(1))
  expect(apiClient.post).toHaveBeenCalledTimes(1)
  expect(get).toHaveBeenCalledTimes(3)
  expect(screen.queryAllByText('public-new')).toHaveLength(isPublic ? 1 : 0)
  expect(mockRejected).not.toHaveBeenCalled()
  expect(mockToast).toHaveBeenCalledTimes(1)
  expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: '記錄成功' }))
})

it.each([
  ['只有識別碼', { id: 'new' }],
  ['未提供攀登類型', { id: 'new', is_public: true }],
  ['未知攀登類型', { ...publicAscent('new'), ascent_type: 'unknown' }],
  ['未提供日期', { ...publicAscent('new'), ascent_date: undefined }],
  ['日期無效', { ...publicAscent('new'), ascent_date: '2026-02-30' }],
])('新增成功但卡片資料不完整時只重讀公開列表（%s）', async (_, receipt) => {
  let reads = 0
  let finish!: () => void
  const gate = new Promise<void>((resolve) => {
    finish = resolve
  })
  get.mockImplementation(async (path) => {
    if (path.endsWith('/summary')) return { data: { data: null } }
    if (++reads === 1) return { data: { data: [publicAscent('old')] } }
    await gate
    return {
      data: {
        data: [
          publicAscent('new'),
          publicAscent('old'),
          { ...publicAscent('bad'), ascent_date: 'invalid' },
          { ...publicAscent('private'), is_public: false },
        ],
      },
    }
  })
  jest
    .mocked(apiClient.post)
    .mockResolvedValueOnce({ status: 201, data: { success: true, data: receipt } })
  mountRoute()
  await screen.findByText('public-old')
  fireEvent.click(screen.getByText('記錄攀爬'))
  fireEvent.click(screen.getByText('送出紀錄'))
  await waitFor(() => expect(mockSaved).toHaveBeenCalledTimes(1))
  expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: '記錄成功' }))
  expect(screen.queryByText('public-new')).not.toBeInTheDocument()
  expect(reads).toBe(2)
  await act(async () => finish())
  expect(screen.getAllByText('public-new')).toHaveLength(1)
  expect(screen.getAllByText('public-old')).toHaveLength(1)
  expect(screen.queryByText(/public-(bad|private)/)).not.toBeInTheDocument()
  expect(apiClient.post).toHaveBeenCalledTimes(1)
  expect(mockRejected).not.toHaveBeenCalled()
  expect(mockToast).toHaveBeenCalledTimes(1)
})

it.each(['讀取失敗', '切換帳號'])('重新讀取公開卡片不影響已完成的儲存（%s）', async (mode) => {
  let finish!: () => void
  const gate = new Promise<void>((resolve) => {
    finish = resolve
  })
  let reads = 0
  get.mockImplementation(async (path) => {
    if (path.endsWith('/summary')) return { data: { data: null } }
    if (++reads === 2) {
      await gate
      if (mode === '讀取失敗') throw new Error('列表暫時無法使用')
      return { data: { data: [publicAscent('late')] } }
    }
    return { data: { data: [publicAscent(mockUser!)] } }
  })
  jest.mocked(apiClient.post).mockResolvedValueOnce({ data: { data: { id: 'late' } } })
  const change = mountRoute()
  await screen.findByText('public-alice')
  fireEvent.click(screen.getByText('記錄攀爬'))
  fireEvent.click(screen.getByText('送出紀錄'))
  await waitFor(() => expect(mockSaved).toHaveBeenCalledTimes(1))
  expect(reads).toBe(2)
  if (mode === '切換帳號') {
    change('bob')
    await screen.findByText('public-bob')
  }
  await act(async () => finish())
  expect(screen.getAllByText(/^public-/)).toHaveLength(1)
  expect(screen.getByText('public-' + mockUser)).toBeInTheDocument()
  expect(apiClient.post).toHaveBeenCalledTimes(1)
  expect(mockRejected).not.toHaveBeenCalled()
  expect(mockToast).toHaveBeenCalledTimes(1)
  expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: '記錄成功' }))
})

it('個人頁新增結果未明時重查本人的紀錄與統計，不誤報新增失敗', async () => {
  jest
    .mocked(apiClient.post)
    .mockRejectedValueOnce({ isAxiosError: true, response: { status: 503 } })
  mount()
  await actions()
  fireEvent.click(screen.getByRole('button', { name: '新增紀錄' }))
  fireEvent.click(screen.getByText('送出紀錄'))
  await waitFor(() => expect(mockRejected).toHaveBeenCalledTimes(1))
  expect(apiClient.post).toHaveBeenCalledTimes(1)
  expect(get).toHaveBeenCalledTimes(4)
  expect(mockToast).not.toHaveBeenCalled()
  expect(screen.getByText('送出紀錄')).toBeInTheDocument()
})
it('推薦計次無法寫入也不會把已儲存的紀錄當成失敗', async () => {
  const storage = jest.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw new Error('無可用空間')
  })
  try {
    jest.mocked(apiClient.post).mockResolvedValueOnce({ data: { data: { id: 'new' } } })
    mount()
    await actions()
    fireEvent.click(screen.getByRole('button', { name: '新增紀錄' }))
    fireEvent.click(screen.getByText('送出紀錄'))
    await waitFor(() => expect(mockSaved).toHaveBeenCalledTimes(1))
    expect(storage).toHaveBeenCalled()
    expect(mockRejected).not.toHaveBeenCalled()
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: '新增成功' }))
    expect(screen.queryByText('送出紀錄')).not.toBeInTheDocument()
  } finally {
    storage.mockRestore()
  }
})

it.each([
  '先前快照',
  '已含新紀錄',
  '載入失敗',
])('晚到的公開列表保留剛新增的紀錄且不重複（%s）', async (mode) => {
  let finish!: () => void
  const gate = new Promise<void>((resolve) => {
    finish = resolve
  })
  get.mockImplementation(async (path) => {
    if (path.endsWith('/summary')) return { data: { data: null } }
    await gate
    if (mode === '載入失敗') throw new Error('列表暫時無法使用')
    const data = [publicAscent('old')]
    if (mode === '已含新紀錄') data.unshift(publicAscent('new'))
    return { data: { data } }
  })
  mountRoute()
  jest.mocked(apiClient.post).mockResolvedValueOnce({ data: { data: publicAscent('new') } })
  fireEvent.click(screen.getByText('記錄攀爬'))
  fireEvent.click(screen.getByText('送出紀錄'))
  await waitFor(() => expect(mockSaved).toHaveBeenCalledTimes(1))
  await act(async () => {
    finish()
    await gate
  })
  expect(screen.getAllByText('public-new')).toHaveLength(1)
  if (mode !== '載入失敗') expect(screen.getByText('public-old')).toBeInTheDocument()
})

it('同內容刻意新增兩次會產生不同的操作識別碼，保留原始欄位', async () => {
  const post = jest.mocked(apiClient.post)
  post.mockResolvedValue({ data: { success: true, data: { id: 'saved' } } })
  const { result } = renderHook(() => useAscents('alice'))
  const body = Object.freeze({
    route_id: 'r',
    ascent_type: 'redpoint',
    ascent_date: '2026-01-01',
  } as const)
  await act(async () => {
    await result.current.createAscent(body)
    await result.current.createAscent(body)
  })
  expect(post).toHaveBeenCalledTimes(2)
  const ids = post.mock.calls.map(([, data]) => (data as { operation_id: string }).operation_id)
  expect(ids).toEqual([expect.any(String), expect.any(String)])
  expect(ids[0]).not.toEqual(ids[1])
  expect(body).not.toHaveProperty('operation_id')
})
