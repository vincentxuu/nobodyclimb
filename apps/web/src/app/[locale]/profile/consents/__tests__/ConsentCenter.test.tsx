import { CONSENT_SCOPES, type ConsentCenter } from '@nobodyclimb/schemas'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import apiClient from '@/lib/api/client'
import ConsentCenterClient from '../ConsentCenterClient'

jest.mock('@/lib/api/client', () => ({
  __esModule: true,
  default: { get: jest.fn(), put: jest.fn(), delete: jest.fn() },
}))
jest.mock('@/i18n/navigation', () => ({
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}))
jest.mock('@/components/profile/layout/ProfilePageLayout', () => ({
  __esModule: true,
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))
let mockUser: string | null
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign(
    (selector: (s: unknown) => unknown) =>
      selector({
        status: mockUser ? 'signIn' : 'signOut',
        user: mockUser ? { id: mockUser } : null,
      }),
    {
      getState: () => ({
        status: mockUser ? 'signIn' : 'signOut',
        user: mockUser ? { id: mockUser } : null,
      }),
    }
  ),
}))

const get = jest.mocked(apiClient.get)
const put = jest.mocked(apiClient.put)
const revoke = jest.mocked(apiClient.delete)
const share = {
  id: 'a'.repeat(32),
  scope: 'location' as const,
  recipient_id: 'contact-A',
  resource_type: 'trip' as const,
  expires_at: '2099-01-01T00:00:00.000Z',
}
const response = (health = false, shares: ConsentCenter['shares'] = []) => ({
  data: {
    success: true,
    data: {
      consents: CONSENT_SCOPES.map((scope) => ({
        scope,
        granted: scope === 'health' ? health : scope === 'location' && shares.length > 0,
        revision: scope === 'health' && health ? 4 : 0,
        updated_at: null,
      })),
      shares,
    },
  },
})

function mount(client = new QueryClient()) {
  function view() {
    return (
      <QueryClientProvider client={client}>
        <ConsentCenterClient />
      </QueryClientProvider>
    )
  }
  const rendered = render(view())
  return () => rendered.rerender(view())
}

beforeEach(() => {
  jest.resetAllMocks()
  mockUser = 'alice'
})

it('未登入不讀取或顯示同意紀錄', () => {
  mockUser = null
  mount()
  expect(get).not.toHaveBeenCalled()
  expect(screen.queryByText('同意中心')).not.toBeInTheDocument()
})

it('預設全關，明確選擇才寫入，撤回時帶入最新版本', async () => {
  get
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce(response(true))
    .mockResolvedValueOnce(response())
  put.mockResolvedValue({ data: { success: true } })
  mount()
  expect(await screen.findAllByText('未同意')).toHaveLength(4)
  expect(put).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '同意 · 健康資料' }))
  const owner = { params: { expected_user_id: 'alice' } }
  expect(await screen.findByRole('button', { name: '撤回同意 · 健康資料' })).toBeEnabled()
  expect(put).toHaveBeenCalledWith('/consents/health', { granted: true, revision: 0 }, owner)
  expect(screen.getAllByText('未同意')).toHaveLength(3)
  fireEvent.click(screen.getByRole('button', { name: '撤回同意 · 健康資料' }))
  await waitFor(() => expect(screen.getAllByText('未同意')).toHaveLength(4))
  expect(screen.getByRole('link', { name: '查看或刪除 AI 記憶' })).toHaveAttribute(
    'href',
    '/profile/ai-memory'
  )
  expect(revoke).not.toHaveBeenCalled()
  expect(put).toHaveBeenLastCalledWith('/consents/health', { granted: false, revision: 4 }, owner)
  expect(put).toHaveBeenCalledTimes(2)
})

it('版本衝突重新讀取，不自動重送', async () => {
  get.mockResolvedValueOnce(response()).mockResolvedValueOnce(response(true))
  put.mockRejectedValue({ response: { status: 409 } })
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '同意 · 健康資料' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('其他裝置')
  expect(screen.getByRole('button', { name: '撤回同意 · 健康資料' })).toBeEnabled()
  expect(put).toHaveBeenCalledTimes(1)
})

it('帳號切換時立即清除舊分享並綁定目前帳號', async () => {
  get.mockResolvedValueOnce(response(true, [share])).mockResolvedValueOnce(response())
  const rerender = mount()
  expect(await screen.findByText('接收帳號 contact-A')).toBeVisible()
  mockUser = 'bob'
  rerender()
  expect(screen.queryByText('接收帳號 contact-A')).not.toBeInTheDocument()
  expect(await screen.findAllByText('未同意')).toHaveLength(4)
  expect(get).toHaveBeenLastCalledWith(
    '/consents',
    expect.objectContaining({ params: { expected_user_id: 'bob' } })
  )
})

it('顯示分享項目及有效期限，停止單筆分享時不修改同意', async () => {
  get
    .mockResolvedValueOnce(
      response(false, [
        share,
        { ...share, id: 'b'.repeat(32), expires_at: '2001-01-01T00:00:00.000Z' },
      ])
    )
    .mockResolvedValueOnce(response())
  revoke.mockResolvedValue({ data: { success: true } })
  mount()
  const button = await screen.findByRole('button', { name: '停止與 contact-A 分享行程' })
  expect(screen.getByText(/到期時間/)).toHaveAttribute('dateTime', share.expires_at)
  fireEvent.click(button)
  expect(await screen.findByText('目前沒有有效的分享連結。')).toBeVisible()
  expect(revoke).toHaveBeenCalledWith('/consents/shares/' + share.id, {
    params: { expected_user_id: 'alice' },
  })
  expect(put).not.toHaveBeenCalled()
})

it('讀取失敗不顯示假資料，可重試', async () => {
  get.mockRejectedValueOnce({ response: { status: 403 } }).mockResolvedValueOnce(response())
  mount()
  expect(await screen.findByRole('alert')).toHaveTextContent('無法載入')
  expect(screen.queryByText('未同意')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '重試' }))
  expect(await screen.findAllByText('未同意')).toHaveLength(4)
})

it('撤回失敗不清除分享，也不自動重送', async () => {
  get.mockResolvedValue(response(false, [share]))
  revoke.mockRejectedValueOnce({ response: { status: 503 } })
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '停止與 contact-A 分享行程' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('無法確認變更結果')
  expect(screen.getByText('接收帳號 contact-A')).toBeVisible()
  expect(revoke).toHaveBeenCalledTimes(1)
})

it('離線決定不排入待送佇列，恢復網路時只重新讀取', async () => {
  get.mockResolvedValue(response())
  mount()
  const button = await screen.findByRole('button', { name: '同意 · 健康資料' })
  try {
    act(() => onlineManager.setOnline(false))
    fireEvent.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent('無法確認變更結果')
    expect(put).not.toHaveBeenCalled()
  } finally {
    act(() => onlineManager.setOnline(true))
  }
  await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(1))
  expect(put).not.toHaveBeenCalled()
})

function ptResponse(revision: number, pt_resources: string[]) {
  const result = response()
  Object.assign(result.data.data.consents.find((record) => record.scope === 'pt')!, {
    revision,
    pt_resources,
    granted: pt_resources.length > 0,
  })
  return result
}

const savePt = () => screen.getByRole('button', { name: '儲存分享範圍' })
const choice = (name: string) => screen.getByRole('checkbox', { name })

it('物理治療師分享預設不勾選，明確儲存才送選取項目，移除項目不撤回其餘類別', async () => {
  get
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce(ptResponse(1, ['pain_log', 'ascent']))
    .mockResolvedValueOnce(ptResponse(2, ['ascent']))
    .mockResolvedValueOnce(ptResponse(3, []))
  put.mockResolvedValue({ data: { success: true } })
  mount()
  expect(await screen.findAllByRole('checkbox')).toHaveLength(4)
  for (const box of screen.getAllByRole('checkbox')) expect(box).not.toBeChecked()
  expect(savePt()).toBeDisabled()
  fireEvent.click(choice('攀登紀錄'))
  fireEvent.click(choice('疼痛回報'))
  expect(put).not.toHaveBeenCalled()
  fireEvent.click(savePt())
  const owner = { params: { expected_user_id: 'alice' } }
  await screen.findByRole('button', { name: '撤回同意 · 物理治療師分享' })
  expect(put).toHaveBeenCalledWith(
    '/consents/pt',
    { revision: 0, granted: true, pt_resources: ['pain_log', 'ascent'] },
    owner
  )
  expect(savePt()).toBeDisabled()
  fireEvent.click(choice('疼痛回報'))
  fireEvent.click(savePt())
  await waitFor(() => expect(put).toHaveBeenCalledTimes(2))
  expect(put).toHaveBeenLastCalledWith(
    '/consents/pt',
    { revision: 1, granted: true, pt_resources: ['ascent'] },
    owner
  )
  await waitFor(() => expect(choice('攀登紀錄')).toBeEnabled())
  expect(choice('攀登紀錄')).toBeChecked()
  expect(choice('疼痛回報')).not.toBeChecked()
  fireEvent.click(choice('攀登紀錄'))
  fireEvent.click(savePt())
  await waitFor(() => expect(put).toHaveBeenCalledTimes(3))
  expect(put).toHaveBeenLastCalledWith('/consents/pt', { revision: 2, granted: false }, owner)
  await waitFor(() => expect(screen.getAllByText('未同意')).toHaveLength(4))
})

it('未儲存的分享勾選不跨帳號，也不干擾本人撤回全部類別', async () => {
  get
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce(ptResponse(3, ['injury_summary']))
    .mockResolvedValueOnce(ptResponse(4, []))
  put.mockResolvedValue({ data: { success: true } })
  const rerender = mount()
  fireEvent.click(await screen.findByRole('checkbox', { name: '復健紀錄' }))
  mockUser = 'bob'
  rerender()
  await screen.findByRole('button', { name: '撤回同意 · 物理治療師分享' })
  expect(choice('復健紀錄')).not.toBeChecked()
  expect(choice('就醫摘要')).toBeChecked()
  expect(savePt()).toBeDisabled()
  fireEvent.click(choice('復健紀錄'))
  fireEvent.click(screen.getByRole('button', { name: '撤回同意 · 物理治療師分享' }))
  await waitFor(() => expect(screen.getAllByText('未同意')).toHaveLength(4))
  expect(put).toHaveBeenCalledWith(
    '/consents/pt',
    { granted: false, revision: 3 },
    { params: { expected_user_id: 'bob' } }
  )
  for (const box of screen.getAllByRole('checkbox')) expect(box).not.toBeChecked()
})

it('分享選項衝突後只呈現最新版本，不能重送舊選項', async () => {
  get.mockResolvedValueOnce(response()).mockResolvedValueOnce(ptResponse(2, ['ascent']))
  put.mockRejectedValue({ response: { status: 409 } })
  mount()
  fireEvent.click(await screen.findByRole('checkbox', { name: '復健紀錄' }))
  fireEvent.click(savePt())
  expect(await screen.findByRole('alert')).toHaveTextContent('其他裝置')
  expect(choice('復健紀錄')).not.toBeChecked()
  expect(choice('攀登紀錄')).toBeChecked()
  expect(savePt()).toBeDisabled()
  expect(put).toHaveBeenCalledTimes(1)
})

it('重新讀取相同分享版本也清除尚未儲存的選擇', async () => {
  get.mockResolvedValueOnce(response()).mockResolvedValueOnce(response(true))
  put.mockResolvedValue({ data: { success: true } })
  mount()
  fireEvent.click(await screen.findByRole('checkbox', { name: '疼痛回報' }))
  expect(savePt()).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: '同意 · 健康資料' }))
  await screen.findByRole('button', { name: '撤回同意 · 健康資料' })
  expect(choice('疼痛回報')).not.toBeChecked()
  expect(savePt()).toBeDisabled()
  expect(put).toHaveBeenCalledTimes(1)
})

it('重讀時間與資料相同仍清除未儲存的 PT 分享選擇', async () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now())
  try {
    get.mockResolvedValue(response())
    const client = new QueryClient()
    mount(client)
    fireEvent.click(await screen.findByRole('checkbox', { name: '疼痛回報' }))
    expect(savePt()).toBeEnabled()
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['consents', 'alice'] })
    })
    expect(get).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(choice('疼痛回報')).not.toBeChecked())
    expect(savePt()).toBeDisabled()
    expect(put).not.toHaveBeenCalled()
  } finally {
    clock.mockRestore()
  }
})

it('切換帳號後舊畫面尚未卸載也不送出決定', async () => {
  get.mockResolvedValue(response())
  put.mockResolvedValue({ data: { success: true } })
  mount()
  const button = await screen.findByRole('button', { name: '同意 · 健康資料' })
  mockUser = 'bob'
  fireEvent.click(button)
  await screen.findByRole('alert')
  expect(get).toHaveBeenCalledTimes(1)
  expect(put).not.toHaveBeenCalled()
})

it('重新開啟同意中心時，重新驗證前不顯示快取中的授權與接收人', async () => {
  const client = new QueryClient()
  client.setQueryData(['consents', 'alice'], { ...response(true, [share]).data.data, readId: 1 })
  let finish!: (r: ReturnType<typeof response>) => void
  get.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  mount(client)
  expect(get).toHaveBeenCalledTimes(1)
  expect(screen.queryByText('接收帳號 contact-A')).toBeNull()
  expect(screen.queryByRole('button', { name: '撤回同意 · 健康資料' })).toBeNull()
  await act(async () => finish(response()))
  expect(await screen.findAllByText('未同意')).toHaveLength(4)
  expect(screen.queryByText('接收帳號 contact-A')).toBeNull()
  expect(put).not.toHaveBeenCalled()
  expect(revoke).not.toHaveBeenCalled()
})
