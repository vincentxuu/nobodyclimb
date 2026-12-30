import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import LoginPage from '@/app/[locale]/auth/login/page'

const mockRouter = { replace: jest.fn(), push: jest.fn() }
const mockLogin = jest.fn()
let mockStatus = 'signOut'
jest.mock('@/i18n/navigation', () => ({ Link: 'a', useRouter: () => mockRouter }))
jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ signIn: mockLogin, signInWithGoogle: mockLogin, isLoading: false }),
}))
jest.mock('@/store/authStore', () => ({ useAuthStore: () => ({ status: mockStatus }) }))
jest.mock('@/components/shared/page-transition', () => ({ PageTransition: 'div' }))
jest.mock('@/lib/constants', () => ({ GOOGLE_CLIENT_ID: 'test' }))
jest.mock('@react-oauth/google', () => ({
  GoogleLogin: ({ onSuccess }: { onSuccess: (v: { credential: string }) => void }) => (
    <button type="button" onClick={() => onSuccess({ credential: 'fake' })}>
      Google
    </button>
  ),
}))
function visit(path: string) {
  window.history.replaceState(null, '', '/auth/login?callbackUrl=' + encodeURIComponent(path))
  return render(<LoginPage />)
}
beforeEach(() => {
  jest.clearAllMocks()
  mockStatus = 'signOut'
})
it.each(['/profile/ascents', '/zh/profile/ascents'])('密碼登入返回 %s', async (path) => {
  mockLogin.mockResolvedValueOnce({ success: true })
  const { container } = visit(path)
  fireEvent.submit(container.querySelector('form')!)
  await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/profile/ascents'))
})
it.each([
  '//example.org',
  '/ja/profile/ascents',
  '/profile/ascents#bad',
  'https://example.org',
  '',
])('已登入忽略無效路徑 %s', (path) => {
  mockStatus = 'signIn'
  visit(path)
  expect(mockRouter.replace).toHaveBeenCalledWith('/')
})
it.each([true, false])('先收到登入狀態仍等待 Google 結果 isNewUser=%s', async (isNewUser) => {
  let finish!: (result: unknown) => void
  mockLogin.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve
    })
  )
  const { rerender } = visit('/profile/ascents')
  fireEvent.click(screen.getByText('Google'))
  mockStatus = 'signIn'
  rerender(<LoginPage />)
  expect(mockRouter.replace).not.toHaveBeenCalled()
  await act(async () => finish({ success: true, isNewUser }))
  expect(mockRouter.replace).toHaveBeenCalledTimes(1)
  expect(mockRouter.replace).toHaveBeenCalledWith(
    isNewUser ? '/auth/profile-setup/basic-info' : '/profile/ascents'
  )
})
