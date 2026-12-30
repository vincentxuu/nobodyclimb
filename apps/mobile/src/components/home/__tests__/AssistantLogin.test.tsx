import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import LoginScreen from '../../../../app/auth/login'

const mockRouter = { replace: jest.fn() }
const mockLogin = jest.fn()
const mockGoogleLogin = jest.fn()
let mockGoogleResponse: unknown
let mockStatus = 'signOut'
let mockReturnTo: unknown
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ returnTo: mockReturnTo }),
  useRouter: () => mockRouter,
  Link: jest.requireActual('react-native').View,
}))
jest.mock('@/store/authStore', () => ({
  useAuthStore: (select?: (state: unknown) => unknown) => {
    const state = {
      status: mockStatus,
      login: mockLogin,
      signInWithGoogle: mockGoogleLogin,
      isLoading: false,
    }
    return select ? select(state) : state
  },
}))
jest.mock('react-native-reanimated', () => ({
  ...jest.requireActual('react-native-reanimated'),
  __esModule: true,
  FadeInDown: { duration: jest.fn() },
}))
jest.mock('expo-web-browser', () => ({ maybeCompleteAuthSession: jest.fn() }))
jest.mock('expo-auth-session/providers/google', () => ({
  useAuthRequest: () => [{}, mockGoogleResponse, jest.fn()],
}))
jest.mock('@/components/auth/GoogleAuthButton', () => {
  const previous = process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID
  process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID = 'test'
  const button = jest.requireActual('@/components/auth/GoogleAuthButton')
  if (previous === undefined) delete process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID
  else process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID = previous
  return button
})

beforeEach(() => {
  jest.clearAllMocks()
  mockGoogleResponse = null
  mockReturnTo = 'ascents'
  mockStatus = 'signOut'
})

function submit() {
  fireEvent.changeText(screen.getByPlaceholderText('電子郵件'), 'test@example.com')
  fireEvent.changeText(screen.getByPlaceholderText('密碼'), 'test')
  fireEvent.press(screen.getByText('登入'))
}

it('登入失敗可重試，成功只返回攀登紀錄一次', async () => {
  mockLogin
    .mockResolvedValueOnce({ success: false, error: '無法登入' })
    .mockResolvedValueOnce({ success: true })
  const { rerender } = render(<LoginScreen />)
  submit()
  expect(await screen.findByText('無法登入')).toBeTruthy()
  expect(mockRouter.replace).not.toHaveBeenCalled()
  submit()
  await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/profile/ascents'))
  mockStatus = 'signIn'
  rerender(<LoginScreen />)
  expect(mockRouter.replace).toHaveBeenCalledTimes(1)
})

it('還原登入狀態完成後返回攀登紀錄', () => {
  mockStatus = 'idle'
  const { rerender } = render(<LoginScreen />)
  expect(mockRouter.replace).not.toHaveBeenCalled()
  mockStatus = 'signIn'
  rerender(<LoginScreen />)
  expect(mockRouter.replace).toHaveBeenCalledWith('/profile/ascents')
})

it.each([
  undefined,
  'https://example.com',
  '//example.com',
  '/other',
  ['ascents'],
])('未提供或不接受的返回參數 %p 走首頁', (returnTo) => {
  mockReturnTo = returnTo
  mockStatus = 'signIn'
  render(<LoginScreen />)
  expect(mockRouter.replace).toHaveBeenCalledWith('/')
})

it.each([
  { isNewUser: true, returnTo: 'ascents', destination: '/auth/profile-setup/basic-info' },
  { isNewUser: false, returnTo: 'ascents', destination: '/profile/ascents' },
  { isNewUser: false, returnTo: undefined, destination: '/' },
])('Google 登入後只導向 $destination', async ({ isNewUser, returnTo, destination }) => {
  mockReturnTo = returnTo
  mockGoogleLogin.mockResolvedValueOnce({ isNewUser })
  const { rerender } = render(<LoginScreen />)
  mockGoogleResponse = { type: 'success', params: { id_token: 'test' } }
  rerender(<LoginScreen />)
  await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(destination))
  mockStatus = 'signIn'
  rerender(<LoginScreen />)
  expect(mockRouter.replace).toHaveBeenCalledTimes(1)
})
