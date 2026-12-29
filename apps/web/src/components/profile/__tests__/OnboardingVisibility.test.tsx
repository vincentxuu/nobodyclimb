import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import SelfIntroPage from '@/app/[locale]/auth/profile-setup/self-intro/page'
import client from '@/lib/api/client'

jest.mock('@/lib/api/client', () => ({ put: jest.fn(), post: jest.fn() }))
jest.mock('@/i18n/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ status: 'signIn' }) }))
jest.mock('@/lib/hooks/useBiographyStoryText', () => ({ useBiographyStoryText: () => ({}) }))
jest.mock('@/lib/hooks/useQuestions', () => ({ useQuestions: () => ({}) }))
jest.mock('@/components/shared/page-transition', () => ({
  PageTransition: ({ children }: { children: React.ReactNode }) => children,
}))
jest.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast: jest.fn() }) }))

beforeEach(() => jest.clearAllMocks())
it.each([false, true])('註冊時只依本人選擇公開，重試建立過程保持私密 (%s)', async (publish) => {
  jest
    .mocked(client.put)
    .mockRejectedValueOnce({ response: { status: 404 } })
    .mockResolvedValueOnce({ data: { success: true } })
  jest.mocked(client.post).mockResolvedValueOnce({ data: { success: true } })
  render(<SelfIntroPage />)
  const box = screen.getByRole('checkbox', { name: 'makeProfilePublic' })
  expect(box).not.toBeChecked()
  if (publish) fireEvent.click(box)
  fireEvent.click(screen.getByRole('button', { name: 'finishButton' }))
  await waitFor(() => expect(client.put).toHaveBeenCalledTimes(2))
  expect(client.post).toHaveBeenCalledWith(
    '/biographies',
    expect.objectContaining({ is_public: 0, visibility: 'private' })
  )
  expect(client.put).toHaveBeenLastCalledWith(
    '/biographies/me',
    expect.objectContaining({ visibility: publish ? 'public' : 'private' })
  )
})
