import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render } from '@testing-library/react-native'
import { apiClient } from '@/lib/api'
import { ClimberPrivacySettings } from '../ClimberPrivacySettings'

jest.mock('@/lib/api', () => ({ apiClient: { get: jest.fn(), put: jest.fn() } }))
const get = apiClient.get as jest.Mock
const put = apiClient.put as jest.Mock
const adult = {
  age_band: 'adult',
  ascent_visibility: 'public',
  revision: 7,
  default_is_public: true,
}
const minor = {
  age_band: 'under_18',
  ascent_visibility: 'private',
  revision: 8,
  default_is_public: false,
}
const ok = (data: typeof adult) => ({ data: { success: true, data } })
function setup() {
  const client = new QueryClient()
  const panel = (id: string) => (
    <QueryClientProvider client={client}>
      <ClimberPrivacySettings key={id} userId={id} />
    </QueryClientProvider>
  )
  const view = render(panel('alice'))
  return { ...view, switchUser: () => view.rerender(panel('bob')) }
}
beforeEach(() => {
  jest.resetAllMocks()
  get.mockResolvedValueOnce(ok(adult))
})

it.each([
  ['未滿 18 歲', 'under_18'],
  ['不提供', 'unknown'],
])('選擇%s清除預設公開，確認後才寫入且不傳伺服器推導值', async (label, band) => {
  put.mockResolvedValueOnce(ok({ ...minor, age_band: band }))
  const v = setup()
  fireEvent.press(await v.findByText(label))
  expect(v.queryByText('公開')).toBeNull()
  expect(put).not.toHaveBeenCalled()
  fireEvent.press(v.getByText('儲存攀登隱私設定'))
  await v.findByText('攀登隱私設定已儲存。')
  expect(put).toHaveBeenCalledWith(
    '/climber-privacy',
    { age_band: band, ascent_visibility: 'private', revision: 7 },
    { params: { expected_user_id: 'alice' } }
  )
  expect(v.getByText(/目前設定為私密/)).toBeTruthy()
})
it('版本衝突時重新載入，拒絕自動重送舊版', async () => {
  put.mockRejectedValueOnce({ response: { status: 409 } })
  get.mockResolvedValueOnce(ok(minor))
  const v = setup()
  fireEvent.press(await v.findByText('依預設'))
  fireEvent.press(v.getByText('儲存攀登隱私設定'))
  await v.findByText(/其他裝置已變更/)
  expect(put).toHaveBeenCalledTimes(1)
  expect(v.queryByText('公開')).toBeNull()
})
it('切換帳號後不顯示上個帳號的年齡段與偏好', async () => {
  const v = setup()
  await v.findByText('公開')
  get.mockResolvedValueOnce(ok({ ...minor, revision: 7 }))
  v.switchUser()
  expect(v.queryByText('公開')).toBeNull()
  await v.findByText(/目前設定為私密/)
  expect(get).toHaveBeenLastCalledWith(
    '/climber-privacy',
    expect.objectContaining({ params: { expected_user_id: 'bob' } })
  )
})
