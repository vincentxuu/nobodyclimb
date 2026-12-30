import type { UserMemory } from '@nobodyclimb/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import apiClient from '@/lib/api/client'
import AiMemoryPage from '../page'

const mockToast = jest.fn()
let mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false }
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign((select: (auth: typeof mockAuth) => unknown) => select(mockAuth), {
    getState: () => mockAuth,
  }),
}))
jest.mock('@/lib/api/client', () => ({ get: jest.fn(), put: jest.fn(), delete: jest.fn() }))
jest.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: mockToast }) }))
jest.mock(
  '@/components/profile/layout/ProfilePageLayout',
  () =>
    ({ children }: { children: ReactNode }) =>
      children
)
jest.mock('@/components/profile/ProfilePageTitle', () => () => null)

const alice: UserMemory = {
  id: 'm1',
  user_id: 'alice',
  content: '開車',
  memory_key: 'preferred_transport',
  memory_type: 'preference',
  revision: 3,
  source: 'automatic',
  source_message_id: 'msg',
  editable: true,
  updated_at: '2026-12-23T10:00:00Z',
}
const bob = { ...alice, id: 'm2', user_id: 'bob', content: '騎車' }
const reply = (data: UserMemory | UserMemory[]) => ({ data: { success: true, data } })
const get = jest.mocked(apiClient.get)
const put = jest.mocked(apiClient.put)
const remove = jest.mocked(apiClient.delete)
const open = () => {
  const client = new QueryClient()
  const result = render(<AiMemoryPage />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  return { ...result, client }
}
const edit = async (value: string) => {
  fireEvent.click(await screen.findByRole('button', { name: '修正' }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value } })
}
const save = () => fireEvent.click(screen.getByRole('button', { name: '儲存變更' }))

beforeEach(() => {
  jest.resetAllMocks()
  mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false }
  get.mockResolvedValue(reply([alice]))
})

it('取消和空白不寫入，修正送出原始版本與帳號並顯示手動標記', async () => {
  open()
  await edit('  ')
  expect(screen.getByRole('button', { name: '儲存變更' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(put).not.toHaveBeenCalled()
  const changed: UserMemory = { ...alice, content: '大眾運輸', revision: 4, source: 'manual' }
  await edit(' 大眾運輸 ')
  put.mockResolvedValue(reply(changed))
  get.mockResolvedValue(reply([changed]))
  save()
  expect(await screen.findByText('大眾運輸')).toBeVisible()
  expect(screen.getByText('已手動修正')).toBeVisible()
  expect(put).toHaveBeenCalledWith('/ai/memory/m1', {
    content: '大眾運輸',
    revision: 3,
    expected_user_id: 'alice',
  })
})

it('拒絕無效內容時可繼續編輯，衝突後載入新版本', async () => {
  open()
  await edit('錯誤')
  put.mockRejectedValueOnce({ response: { status: 400 } })
  save()
  await waitFor(() =>
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ description: expect.stringContaining('敏感資訊') })
    )
  )
  expect(screen.getByRole('textbox')).toHaveValue('錯誤')
  put.mockRejectedValueOnce({ response: { status: 409 } })
  get.mockResolvedValue(reply([{ ...alice, content: '捷運', revision: 4 }]))
  save()
  expect(await screen.findByText('捷運')).toBeVisible()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(mockToast).toHaveBeenLastCalledWith(
    expect.objectContaining({ description: expect.stringContaining('記憶已變更') })
  )
})

it('切換帳號隔離快取與尚未送出的修正，登出時不留下內容', async () => {
  const { rerender, client } = open()
  await edit('私人草稿')
  expect(client.getQueryData(['ai-memory', 'alice'])).toEqual([alice])
  expect(get).toHaveBeenCalledWith('/ai/memory', {
    signal: expect.anything(),
    params: { expected_user_id: 'alice' },
  })
  get.mockResolvedValue(reply([bob]))
  mockAuth.user = { id: 'bob' }
  rerender(<AiMemoryPage />)
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.queryByText('開車')).toBeNull()
  expect(await screen.findByText('騎車')).toBeVisible()
  expect(client.getQueryData(['ai-memory', 'bob'])).toEqual([bob])
  expect(get).toHaveBeenLastCalledWith('/ai/memory', {
    signal: expect.anything(),
    params: { expected_user_id: 'bob' },
  })
  mockAuth.status = 'signOut'
  rerender(<AiMemoryPage />)
  expect(screen.queryByText('騎車')).toBeNull()
  expect(get).toHaveBeenCalledTimes(2)
  expect(put).not.toHaveBeenCalled()
})

it('登入切換中不讀取，伺服器回傳其他帳號記憶時拒絕顯示', async () => {
  mockAuth.isLoading = true
  const { rerender, client } = open()
  expect(get).not.toHaveBeenCalled()
  mockAuth.isLoading = false
  get.mockResolvedValue(reply([alice, bob]))
  rerender(<AiMemoryPage />)
  expect(await screen.findByRole('alert')).toHaveTextContent('載入失敗')
  expect(screen.queryByText('騎車')).toBeNull()
  expect(client.getQueryData(['ai-memory', 'alice'])).toBeUndefined()
})

it('不可編輯的記憶只能經過確認刪除，攜帶版本和帳號', async () => {
  get.mockResolvedValue(reply([{ ...alice, editable: false }]))
  open()
  fireEvent.click(await screen.findByRole('button', { name: '刪除記憶' }))
  expect(screen.queryByRole('button', { name: '修正' })).toBeNull()
  expect(remove).not.toHaveBeenCalled()
  get.mockResolvedValue(reply([]))
  remove.mockResolvedValue({ status: 204 })
  fireEvent.click(screen.getByRole('button', { name: '刪除' }))
  await waitFor(() =>
    expect(remove).toHaveBeenCalledWith('/ai/memory/m1', {
      params: { revision: 3, expected_user_id: 'alice' },
    })
  )
  expect(await screen.findByText(/目前尚無記憶/)).toBeVisible()
})

it('送出前已切換帳號，即使舊按鈕尚未卸載也不傳送請求', async () => {
  open()
  await edit('捷運')
  mockAuth.user = { id: 'bob' }
  save()
  await waitFor(() =>
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' }))
  )
  expect(put).not.toHaveBeenCalled()
})

it('切換帳號時取消未完成的讀取，不讓遲到的內容寫入新帳號', async () => {
  let complete!: (result: ReturnType<typeof reply>) => void
  get.mockReturnValueOnce(
    new Promise((resolve) => {
      complete = resolve
    })
  )
  const { rerender, client } = open()
  await waitFor(() => expect(get).toHaveBeenCalledTimes(1))
  const signal = get.mock.calls[0][1]?.signal
  mockAuth.user = { id: 'bob' }
  get.mockResolvedValue(reply([bob]))
  rerender(<AiMemoryPage />)
  expect(signal?.aborted).toBe(true)
  complete(reply([alice]))
  expect(await screen.findByText('騎車')).toBeVisible()
  expect(screen.queryByText('開車')).toBeNull()
  expect(client.getQueryData(['ai-memory', 'bob'])).toEqual([bob])
  expect(get).toHaveBeenLastCalledWith('/ai/memory', {
    signal: expect.anything(),
    params: { expected_user_id: 'bob' },
  })
})

const sourceMessage = { user_id: 'alice', message_id: 'msg', content: '我出門通常都開車。' }
const showSource = async () =>
  fireEvent.click(await screen.findByRole('button', { name: '查看原始訊息' }))
it('只有展開才讀取原始訊息，收合後重開不重用已刪除的原文', async () => {
  open()
  await screen.findByText('開車')
  expect(get).toHaveBeenCalledTimes(1)
  get.mockResolvedValueOnce({ data: { success: true, data: sourceMessage } })
  await showSource()
  expect(await screen.findByText(sourceMessage.content)).toBeVisible()
  expect(get).toHaveBeenLastCalledWith('/ai/memory/m1/source', {
    params: { revision: 3, expected_user_id: 'alice' },
    signal: expect.any(AbortSignal),
  })
  fireEvent.click(screen.getByRole('button', { name: '隱藏原始訊息' }))
  expect(screen.queryByText(sourceMessage.content)).toBeNull()
  get.mockRejectedValueOnce({ response: { status: 404 } })
  await showSource()
  expect(await screen.findByRole('alert')).toHaveTextContent('找不到原始訊息')
  expect(screen.queryByText(sourceMessage.content)).toBeNull()
})

it('版本衝突時更新記憶清單並移除舊來源入口', async () => {
  open()
  await screen.findByText('開車')
  get
    .mockRejectedValueOnce({ response: { status: 409 } })
    .mockResolvedValue(reply([{ ...alice, revision: 4, source_message_id: null, content: '地鐵' }]))
  await showSource()
  expect(await screen.findByText('地鐵')).toBeVisible()
  expect(screen.queryByRole('button', { name: /原始訊息/ })).toBeNull()
})

it.each([
  { ...sourceMessage, user_id: 'bob' },
  { ...sourceMessage, message_id: 'wrong' },
])('來源帳號或訊息 ID 不符時拒絕顯示 %p', async (source) => {
  open()
  await screen.findByText('開車')
  get.mockResolvedValueOnce({ data: { success: true, data: source } })
  await showSource()
  expect(await screen.findByRole('alert')).toHaveTextContent('載入失敗')
  expect(screen.queryByText(sourceMessage.content)).toBeNull()
})

it('切換帳號時即使記憶 ID、版本和訊息 ID 相同也不可帶入原文', async () => {
  const { rerender } = open()
  await screen.findByText('開車')
  get.mockResolvedValueOnce({ data: { success: true, data: sourceMessage } })
  await showSource()
  expect(await screen.findByText(sourceMessage.content)).toBeVisible()
  mockAuth.user = { id: 'bob' }
  get.mockResolvedValue(reply([{ ...bob, id: alice.id }]))
  rerender(<AiMemoryPage />)
  expect(screen.queryByText(sourceMessage.content)).toBeNull()
  expect(await screen.findByText('騎車')).toBeVisible()
  expect(screen.getByRole('button', { name: '查看原始訊息' })).toHaveAttribute(
    'aria-expanded',
    'false'
  )
})

describe.each(['來源', '修正', '刪除'])('記憶%s權限失效', (operation) => {
  it.each([401, 403])('收到 %i 時關閉清單與編輯，重讀不復活舊來源', async (status) => {
    const { client } = open()
    await screen.findByText(alice.content)
    const error = { response: { status } }
    if (operation === '來源') {
      get.mockRejectedValueOnce(error)
      await showSource()
    } else if (operation === '修正') {
      await edit('私人草稿')
      put.mockRejectedValueOnce(error)
      save()
    } else {
      remove.mockRejectedValueOnce(error)
      fireEvent.click(screen.getByRole('button', { name: '刪除記憶' }))
      fireEvent.click(screen.getByRole('button', { name: '刪除' }))
    }
    await waitFor(() =>
      expect(client.getQueryCache().findAll({ queryKey: ['ai-memory', 'alice'] })).toHaveLength(0)
    )
    expect(screen.queryByText(alice.content)).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(get).toHaveBeenCalledTimes(operation === '來源' ? 2 : 1)
    get.mockResolvedValue(reply([{ ...alice, content: '重新載入後的記憶' }]))
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button'))
    await screen.findByText('重新載入後的記憶')
    expect(screen.queryByDisplayValue('私人草稿')).toBeNull()
  })
})
it('暫時無法儲存時保留正在編輯的記憶', async () => {
  open()
  await edit('編輯中')
  put.mockRejectedValueOnce({ response: { status: 503 } })
  save()
  await waitFor(() => expect(mockToast).toHaveBeenCalled())
  expect(screen.getByRole('textbox')).toHaveValue('編輯中')
})
