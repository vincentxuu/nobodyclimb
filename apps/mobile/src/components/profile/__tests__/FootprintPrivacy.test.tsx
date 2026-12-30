import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { Switch } from 'react-native'
import { apiClient } from '@/lib/api'
import ClimbingFootprintsSection from '../ClimbingFootprintsSection'

jest.mock('@/lib/api', () => ({ apiClient: { get: jest.fn(), post: jest.fn() } }))
jest.mock('@/components/ui/Icon', () => ({ Icon: () => null }))

it.each([false, true])('新增足跡預設私密，明確選擇才送出公開確認 %s', async (share) => {
  const get = apiClient.get as jest.Mock
  get.mockResolvedValue({ data: { data: [] } })
  const view = render(<ClimbingFootprintsSection isEditing />)
  fireEvent.press(await view.findByText('新增地點'))
  const toggle = view.UNSAFE_getByType(Switch)
  expect(toggle.props.value).toBe(false)
  if (share) fireEvent(toggle, 'valueChange', true)
  fireEvent.changeText(view.getByPlaceholderText('地點名稱'), '岩場')
  fireEvent.press(view.getByText('儲存'))
  await waitFor(() =>
    expect(apiClient.post).toHaveBeenLastCalledWith(
      '/climbing-locations',
      expect.objectContaining({ is_public: share, visibility_confirmed: share })
    )
  )
})
