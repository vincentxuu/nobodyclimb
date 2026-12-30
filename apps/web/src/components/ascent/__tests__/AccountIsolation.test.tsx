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
  AscentCard: () => null,
  AscentForm: ({ open }: { open: boolean }) => (open ? <input aria-label="攀登筆記" /> : null),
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
  default: () => null,
}))
jest.mock('@/components/ascent/AscentCard', () => ({
  AscentCard: ({ ascent }: { ascent: { notes: string } }) => <span>{ascent.notes}</span>,
}))
jest.mock('@/components/ascent/CreateAscentDialog', () => ({ CreateAscentDialog: () => null }))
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
jest.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: jest.fn() }) }))
const get = jest.mocked(apiClient.get)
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
  expect(apiClient.post).toHaveBeenCalledWith('/ascents/with-privacy', body, {
    params: { expected_user_id: 'alice' },
  })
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
  const view = () => <RouteAscentsSection routeId="r" routeName="route" />
  const { rerender } = render(view())
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2))
  fireEvent.click(screen.getByText('記錄攀爬'))
  fireEvent.change(screen.getByLabelText('攀登筆記'), { target: { value: 'private-alice' } })
  mockUser = 'bob'
  rerender(view())
  expect(screen.queryByLabelText('攀登筆記')).not.toBeInTheDocument()
  fireEvent.click(screen.getByText('記錄攀爬'))
  expect(screen.getByLabelText('攀登筆記')).toHaveValue('')
  mockUser = null
  rerender(view())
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
