import AsyncStorage from '@react-native-async-storage/async-storage'
import { useMutation, useQuery } from '@tanstack/react-query'
import { fireEvent, render } from '@testing-library/react-native'
import { Alert } from 'react-native'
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

function mockRoutes() {
  ;(useQuery as jest.Mock).mockImplementation(({ queryKey }) => ({
    data:
      queryKey[0] === 'crags'
        ? [{ id: 'c', name: '測試岩場' }]
        : [{ id: 'r', name: '測試路線', grade: '5.9' }],
  }))
}

it('未逐筆指定公開範圍時交由伺服器判斷', () => {
  mockRoutes()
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

it.each([
  [{ isAxiosError: true, code: 'ERR_NETWORK' }, /請先查看個人攀登紀錄，避免重複新增/],
  [{ isAxiosError: true, response: { status: 404 } }, /新增失敗，請確認欄位後再試一次/],
])('個人頁新增保留心得，依儲存結果提示 %j', (error, message) => {
  mockRoutes()
  const mutate = jest.fn().mockImplementationOnce((_, options) => options.onError(error))
  ;(useMutation as jest.Mock).mockReturnValue({ mutate, isPending: false })
  const onSuccess = jest.fn()
  const view = render(<CreateAscentFlow onSuccess={onSuccess} onCancel={jest.fn()} />)
  fireEvent.press(view.getByText('測試岩場'))
  fireEvent.press(view.getByText('測試路線'))
  fireEvent.changeText(view.getByPlaceholderText('記錄這次攀爬的心得...'), '攀登心得')
  fireEvent.press(view.getByText('新增記錄'))
  expect(mutate).toHaveBeenCalledTimes(1)
  expect(onSuccess).not.toHaveBeenCalled()
  expect(view.getByDisplayValue('攀登心得')).toBeTruthy()
  expect(view.getByText(message)).toBeTruthy()
})

it.each([
  { count: null, failed: null, switched: false, recommend: true },
  { count: '3', failed: null, switched: false, recommend: false },
  { count: 'invalid', failed: null, switched: false, recommend: false },
  { count: '0', failed: 'getItem', switched: false, recommend: false },
  { count: '0', failed: 'setItem', switched: false, recommend: false },
  { count: '0', failed: 'setItem', switched: true, recommend: false },
] as const)('新增完成後處理推薦計數 $count，失敗 $failed，換帳號 $switched', async ({
  count,
  failed,
  switched,
  recommend,
}) => {
  mockRoutes()
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const mutate = jest.fn()
  ;(useMutation as jest.Mock).mockReturnValue({ mutate, isPending: false })
  ;(AsyncStorage.getItem as jest.Mock).mockResolvedValue(count)
  if (failed) {
    ;(AsyncStorage[failed] as jest.Mock).mockImplementationOnce(async () => {
      if (switched) mockAuth.user.id = 'bob'
      throw new Error('storage unavailable')
    })
  }
  try {
    const view = render(<CreateAscentPage />)
    fireEvent.press(view.getByText('測試岩場'))
    fireEvent.press(view.getByText('測試路線'))
    fireEvent.press(view.getByText('新增記錄'))
    await mutate.mock.calls[0][1].onSuccess()
    expect(mutate).toHaveBeenCalledTimes(1)
    if (switched) expect(alert).not.toHaveBeenCalled()
    else {
      expect(alert).toHaveBeenCalledTimes(1)
      expect(alert.mock.calls[0][0]).toBe('新增成功')
      expect(alert.mock.calls[0][1]).toBe(
        recommend ? '攀登記錄已新增。要看看 AI 推薦的下一條路線嗎？' : '攀登記錄已新增'
      )
    }
  } finally {
    mockAuth.user.id = 'alice'
    alert.mockRestore()
  }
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
