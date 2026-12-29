import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { Suspense } from 'react'
import BucketListDetailPage from '@/app/[locale]/bucket-list/[id]/page'
import BucketListPage from '@/app/[locale]/profile/bucket-list/page'
import { usePublicBucketList } from '@/hooks/api/useBucketList'
import api from '@/lib/api/client'
import { bucketListItemInputSchema } from '@/lib/schemas/bucket-list'
import type { BucketListItem } from '@/lib/types'

let mockViewer = 'alice'
const mockAuth = () => ({ status: 'signIn', user: { id: mockViewer }, isLoading: false })
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign(() => mockAuth(), { getState: () => mockAuth() }),
}))
jest.mock('@/lib/api/client', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), put: jest.fn() },
}))
jest.mock(
  '@/components/profile/layout/ProfilePageLayout',
  () =>
    ({ children }: { children: ReactNode }) =>
      children
)
jest.mock('@/components/profile/ProfilePageTitle', () => ({ action }: { action: ReactNode }) => (
  <div data-testid="add">{action}</div>
))
jest.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: jest.fn() }) }))
jest.mock('@/components/bucket-list', () => ({
  BucketListForm: jest.requireActual('../bucket-list-form').BucketListForm,
  BucketListItemCard: ({
    item,
    onEdit,
  }: {
    item: BucketListItem
    onEdit: (_item: BucketListItem) => void
  }) => (
    <button type="button" onClick={() => onEdit(item)}>
      {item.title}
    </button>
  ),
}))
jest.mock('framer-motion', () => ({
  motion: { div: ({ children }: { children: ReactNode }) => <div>{children}</div> },
  AnimatePresence: ({ children }: { children: ReactNode }) => children,
}))
const get = jest.mocked(api.get)
const post = jest.mocked(api.post)
const put = jest.mocked(api.put)
const ok = (data: unknown) => ({ data: { success: true, data } })
const row = {
  id: 'item',
  title: 'PRIVATE',
  biography_id: 'bio',
  is_public: false,
  status: 'active',
}
function PublicList() {
  const { items } = usePublicBucketList('bio')
  return <div data-testid="public">{items.map((item) => item.title)}</div>
}
function page(client: QueryClient) {
  return (
    <QueryClientProvider client={client}>
      <BucketListPage />
      <PublicList />
    </QueryClientProvider>
  )
}
beforeEach(() => {
  mockViewer = 'alice'
  jest.resetAllMocks()
  get.mockImplementation(async (url, options) => {
    if (url === '/biographies/me') return ok({ id: 'bio', user_id: mockViewer })
    return ok(
      options?.params?.expected_user_id === 'alice'
        ? [row]
        : [{ ...row, id: 'visible', title: 'PUBLIC', is_public: true }, row]
    )
  })
  post.mockResolvedValue(ok(row))
  put.mockResolvedValue(ok(row))
})
it('管理頁與公開查詢分離，切換身份後移除舊編輯狀態', async () => {
  const client = new QueryClient()
  const view = render(page(client))
  fireEvent.click(await screen.findByText('PRIVATE'))
  expect(screen.getByDisplayValue('PRIVATE')).toBeInTheDocument()
  expect(screen.getByRole('dialog')).toContainElement(screen.getByDisplayValue('PRIVATE'))
  expect(screen.getByTestId('public')).toHaveTextContent(/^PUBLIC$/)
  expect(get).toHaveBeenCalledWith('/bucket-list/bio', { params: undefined })
  expect(get).toHaveBeenCalledWith('/bucket-list/bio', { params: { expected_user_id: 'alice' } })
  mockViewer = 'bob'
  view.rerender(page(client))
  expect(screen.queryByDisplayValue('PRIVATE')).toBeNull()
  expect(screen.queryByText('PRIVATE')).toBeNull()
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith('/bucket-list/bio', { params: { expected_user_id: 'bob' } })
  )
})
it.each([false, true])('新目標預設私密，公開開關 %s 對應正確送出內容', async (checked) => {
  expect(bucketListItemInputSchema.parse({ title: 'A' }).is_public).toBe(false)
  render(page(new QueryClient()))
  fireEvent.click((await screen.findByTestId('add')).querySelector('button')!)
  const toggle = screen.getByRole('switch', { name: '公開目標' })
  expect(toggle).toHaveAttribute('aria-checked', 'false')
  fireEvent.change(document.getElementById('title')!, { target: { value: 'goal' } })
  if (checked) fireEvent.click(toggle)
  fireEvent.submit(toggle.closest('form')!)
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  const [url, body] = post.mock.calls[0]
  expect(url).toBe('/bucket-list')
  expect(body).toMatchObject({ title: 'goal', expected_user_id: 'alice', is_public: checked })
  if (checked) expect(body).toMatchObject({ visibility_confirmed: true })
  else expect(body).not.toHaveProperty('visibility_confirmed')
})
it.each([
  [false, false],
  [true, false],
  [true, true],
  [false, true],
])('舊目標公開 %s，切換 %s，只在異動時傳送確認', async (initial, toggle) => {
  get.mockImplementation(async (url) =>
    url === '/biographies/me'
      ? ok({ id: 'bio', user_id: 'alice' })
      : ok([{ ...row, is_public: initial }])
  )
  render(page(new QueryClient()))
  fireEvent.click(await screen.findByRole('button', { name: 'PRIVATE' }))
  const control = screen.getByRole('switch', { name: '公開目標' })
  expect(control).toHaveAttribute('aria-checked', String(initial))
  if (toggle) fireEvent.click(control)
  fireEvent.submit(control.closest('form')!)
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
  const [url, body] = put.mock.calls[0]
  expect(url).toBe('/bucket-list/item')
  expect(body).toMatchObject({ expected_user_id: 'alice' })
  if (toggle) expect(body).toMatchObject({ is_public: !initial, visibility_confirmed: true })
  else {
    expect(body).not.toHaveProperty('visibility_confirmed')
    expect(body).not.toHaveProperty('is_public')
  }
})

// jsdom 未提供 Radix Switch 在表單中量測隱藏輸入欄位所需的 ResizeObserver。
const observer = global.ResizeObserver
beforeAll(() => {
  global.ResizeObserver = class {
    observe = jest.fn()
    unobserve = jest.fn()
    disconnect = jest.fn()
  }
})
afterAll(() => {
  global.ResizeObserver = observer
})

jest.mock('@/components/biography/display/ContentActions', () => ({ ContentActions: () => null }))
jest.mock('@/components/ui/breadcrumb', () => ({ Breadcrumb: () => null }))
jest.mock('@/i18n/navigation', () => ({
  Link: ({ children }: { children: ReactNode }) => children,
}))
it('同一網址切換帳號會卸載單筆詳情並重新查詢', async () => {
  const client = new QueryClient()
  const params = Promise.resolve({ id: 'item' })
  const detail = () => (
    <QueryClientProvider client={client}>
      <Suspense fallback={null}>
        <BucketListDetailPage params={params} />
      </Suspense>
    </QueryClientProvider>
  )
  get.mockImplementation(async (url) =>
    url === '/bucket-list/item/item' && mockViewer === 'alice'
      ? ok({ ...row, category: 'other' })
      : ok(null)
  )
  const view = render(<></>)
  await act(async () => {
    view.rerender(detail())
    await params
  })
  expect(await screen.findByText('PRIVATE')).toBeInTheDocument()
  mockViewer = 'bob'
  view.rerender(detail())
  expect(screen.queryByText('PRIVATE')).toBeNull()
  await waitFor(() =>
    expect(get.mock.calls.filter(([url]) => url === '/bucket-list/item/item')).toHaveLength(2)
  )
  expect(screen.queryByText('PRIVATE')).toBeNull()
})

it('表單關閉後恢復清單操作', async () => {
  render(page(new QueryClient()))
  fireEvent.click((await screen.findByTestId('add')).querySelector('button')!)
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(post).not.toHaveBeenCalled()
})
