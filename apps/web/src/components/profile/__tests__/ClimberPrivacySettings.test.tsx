import type { ClimberPrivacy } from '@nobodyclimb/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import apiClient from '@/lib/api/client'
import { ClimberPrivacySettings } from '../ClimberPrivacySettings'

jest.mock('@/lib/api/client', () => ({
  __esModule: true,
  default: { get: jest.fn(), put: jest.fn() },
}))
let mockUser: string | null
jest.mock('@/store/authStore', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) =>
    selector({ status: mockUser ? 'signIn' : 'signOut', user: { id: mockUser } }),
}))
const get = jest.mocked(apiClient.get)
const put = jest.mocked(apiClient.put)
const adult: ClimberPrivacy = {
  age_band: 'adult',
  ascent_visibility: 'public',
  default_is_public: true,
  revision: 3,
}
const minor: ClimberPrivacy = {
  age_band: 'under_18',
  ascent_visibility: 'private',
  default_is_public: false,
  revision: 4,
}
const response = (data: ClimberPrivacy) => ({ data: { success: true, data } })

function mount() {
  const client = new QueryClient()
  const view = () => (
    <QueryClientProvider client={client}>
      <ClimberPrivacySettings />
    </QueryClientProvider>
  )
  const rendered = render(view())
  return () => rendered.rerender(view())
}
beforeEach(() => {
  jest.resetAllMocks()
  mockUser = 'alice'
})
it('登出時不讀取隱私偏好', () => {
  mockUser = null
  mount()
  expect(get).not.toHaveBeenCalled()
})
it.each([
  'unknown',
  'under_18',
])('從成年改為 %s 時移除原本的公開偏好，提交時採用帳號與版本', async (age) => {
  get
    .mockResolvedValueOnce(response(adult))
    .mockResolvedValueOnce(response({ ...minor, age_band: age as ClimberPrivacy['age_band'] }))
  put.mockResolvedValue(response(minor))
  mount()
  fireEvent.change(await screen.findByLabelText('年齡段'), { target: { value: age } })
  expect(screen.getByLabelText('新增紀錄的可見範圍')).toHaveValue('private')
  expect(screen.queryByRole('option', { name: '公開' })).toBeNull()
  expect(put).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '儲存隱私設定' }))
  expect(await screen.findByText('隱私設定已更新。')).toBeInTheDocument()
  expect(put).toHaveBeenCalledWith(
    '/climber-privacy',
    { age_band: age, ascent_visibility: 'private', revision: 3 },
    { params: { expected_user_id: 'alice' } }
  )
  expect(screen.getByText(/「只有我」/)).toBeInTheDocument()
})
it('衝突重讀最新設定，不自動重送', async () => {
  get.mockResolvedValueOnce(response(adult)).mockResolvedValueOnce(response(minor))
  put.mockRejectedValue({ response: { status: 409 } })
  mount()
  fireEvent.change(await screen.findByLabelText('新增紀錄的可見範圍'), {
    target: { value: 'private' },
  })
  fireEvent.click(screen.getByRole('button', { name: '儲存隱私設定' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('其他裝置')
  expect(screen.getByLabelText('年齡段')).toHaveValue('under_18')
  expect(put).toHaveBeenCalledTimes(1)
})
it('切換帳號時移除舊資料與草稿，依新帳號載入', async () => {
  get.mockResolvedValueOnce(response(adult)).mockResolvedValueOnce(response(minor))
  const rerender = mount()
  await screen.findByText(/「公開」/)
  mockUser = 'bob'
  rerender()
  expect(screen.queryByText(/「公開」/)).toBeNull()
  await waitFor(() => expect(screen.getByLabelText('年齡段')).toHaveValue('under_18'))
  expect(get).toHaveBeenLastCalledWith(
    '/climber-privacy',
    expect.objectContaining({ params: { expected_user_id: 'bob' } })
  )
})
