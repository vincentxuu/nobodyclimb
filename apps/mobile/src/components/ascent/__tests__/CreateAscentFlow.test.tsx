import { useMutation, useQuery } from '@tanstack/react-query'
import { fireEvent, render } from '@testing-library/react-native'
import { apiClient } from '@/lib/api'
import CreateAscentPage from '../../../../app/profile/ascents/create'
import { CreateAscentFlow } from '../CreateAscentFlow'

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
}))
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), replace: jest.fn() }) }))

const mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false }
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign((select: Function) => select(mockAuth), { getState: () => mockAuth }),
}))
jest.mock('@/lib/api', () => ({
  apiClient: {
    get: jest.fn().mockResolvedValue({ data: { data: { crags: [], routes: [] } } }),
    post: jest.fn().mockResolvedValue({ data: { data: { id: 'new-1' } } }),
  },
}))

jest.mock('@tanstack/react-query', () => {
  const actual = jest.requireActual('@tanstack/react-query')
  return {
    ...actual,
    useQuery: jest.fn().mockReturnValue({ data: [], isLoading: false }),
    useMutation: jest.fn().mockReturnValue({ mutate: jest.fn(), isPending: false }),
    useQueryClient: jest.fn().mockReturnValue({ invalidateQueries: jest.fn() }),
  }
})

describe('CreateAscentFlow', () => {
  it('renders step 1 (crag search) initially', () => {
    const { getByText } = render(<CreateAscentFlow onSuccess={jest.fn()} onCancel={jest.fn()} />)
    expect(getByText('選擇岩場')).toBeTruthy()
  })

  it('renders search input on step 1', () => {
    const { getByPlaceholderText } = render(
      <CreateAscentFlow onSuccess={jest.fn()} onCancel={jest.fn()} />
    )
    expect(getByPlaceholderText('搜尋岩場名稱...')).toBeTruthy()
  })

  it('calls onCancel when cancel button pressed', () => {
    const onCancel = jest.fn()
    const { getByText } = render(<CreateAscentFlow onSuccess={jest.fn()} onCancel={onCancel} />)
    fireEvent.press(getByText('取消'))
    expect(onCancel).toHaveBeenCalled()
  })

  it('shows step indicator', () => {
    const { getByTestId } = render(<CreateAscentFlow onSuccess={jest.fn()} onCancel={jest.fn()} />)
    expect(getByTestId('step-indicator')).toBeTruthy()
  })
})

it('未逐筆指定公開範圍時交由伺服器判斷', () => {
  ;(useQuery as jest.Mock).mockImplementation(({ queryKey }) => ({
    data:
      queryKey[0] === 'crags'
        ? [{ id: 'c', name: '測試岩場' }]
        : [{ id: 'r', name: '測試路線', grade: '5.9' }],
  }))
  ;(useMutation as jest.Mock).mockImplementation(({ mutationFn }) => ({
    mutate: mutationFn,
    isPending: false,
  }))
  const v = render(<CreateAscentFlow onSuccess={jest.fn()} onCancel={jest.fn()} />)
  fireEvent.press(v.getByText('測試岩場'))
  fireEvent.press(v.getByText('測試路線'))
  expect(v.getByText(/沿用帳號設定/)).toBeTruthy()
  fireEvent.press(v.getByText('新增記錄'))
  expect(apiClient.post).toHaveBeenCalledWith(
    '/ascents/with-privacy',
    expect.objectContaining({ route_id: 'r' }),
    { params: { expected_user_id: 'alice' } }
  )
  expect((apiClient.post as jest.Mock).mock.calls[0][1]).not.toHaveProperty('is_public')
})

it('換帳號後新增表單回到岩場選擇，清掉未送出的私人心得', () => {
  ;(useQuery as jest.Mock).mockImplementation(({ queryKey }) => ({
    data:
      queryKey[0] === 'crags'
        ? [{ id: 'c', name: '岩場A' }]
        : [{ id: 'r', name: '路線A', grade: '5.9' }],
  }))
  const v = render(<CreateAscentPage />)
  fireEvent.press(v.getByText('岩場A'))
  fireEvent.press(v.getByText('路線A'))
  fireEvent.changeText(v.getByPlaceholderText('記錄這次攀爬的心得...'), '私人心得')
  expect(v.getByDisplayValue('私人心得')).toBeTruthy()
  mockAuth.user.id = 'bob'
  v.rerender(<CreateAscentPage />)
  expect(v.queryByDisplayValue('私人心得')).toBeNull()
  expect(v.getByText('選擇岩場')).toBeTruthy()
})
