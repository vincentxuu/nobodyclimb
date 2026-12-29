import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import StoryPromptModal from '@/components/biography/story-prompt-modal'
import { Toast, ToastProvider, ToastViewport } from '@/components/ui/toast'
import { toast } from '@/components/ui/use-toast'
import { storyPromptService } from '@/lib/api/services'
import { useUIStore } from '@/store/uiStore'
import { AuthInitializer } from '../auth-initializer'

const mockAuth = { status: 'idle', user: { id: 'user-1' }, hydrate: jest.fn() }
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign((select: (state: typeof mockAuth) => unknown) => select(mockAuth), {
    getState: () => mockAuth,
  }),
}))
jest.mock('@/lib/utils/tokenStorage', () => ({
  getAccessToken: () => 'test.' + btoa(JSON.stringify({ sub: 'user-1' })) + '.signature',
}))
jest.mock('@/components/ui/use-toast', () => ({ toast: jest.fn() }))
jest.mock('@/lib/api/services', () => ({
  storyPromptService: {
    shouldPrompt: jest.fn().mockResolvedValue({ success: true, data: { should_prompt: true } }),
  },
}))
jest.mock('@/lib/hooks/useQuestions', () => {
  const data = {
    categories: [],
    stories: [{ id: 'climbing_trip', category_id: 'dreams', title: '攀岩旅行' }],
  }
  return {
    ...jest.requireActual('@/lib/hooks/useQuestions'),
    useQuestions: () => ({ data, isLoading: false }),
  }
})

beforeEach(() => {
  jest.clearAllMocks()
  sessionStorage.clear()
  useUIStore.getState().closeStoryPrompt()
})

test('還原登入及重新掛載不觸發故事推薦', () => {
  mockAuth.status = 'idle'
  const view = render(<AuthInitializer />)
  mockAuth.status = 'signIn'
  view.rerender(<AuthInitializer />)
  view.unmount()
  render(<AuthInitializer />)
  expect(storyPromptService.shouldPrompt).not.toHaveBeenCalled()
  expect(toast).not.toHaveBeenCalled()
  expect(useUIStore.getState().isStoryPromptOpen).toBe(false)
})

test('主動登入一次只提示一次，需點選才開啟故事編輯', async () => {
  mockAuth.status = 'signOut'
  const view = render(<AuthInitializer />)
  mockAuth.status = 'signIn'
  view.rerender(<AuthInitializer />)
  await waitFor(() => expect(toast).toHaveBeenCalledTimes(1))
  expect(useUIStore.getState().isStoryPromptOpen).toBe(false)
  render(
    <ToastProvider>
      <Toast>{jest.mocked(toast).mock.calls[0][0].action}</Toast>
      <ToastViewport />
    </ToastProvider>
  )
  fireEvent.click(screen.getByRole('button', { name: '開始寫' }))
  expect(useUIStore.getState().isStoryPromptOpen).toBe(true)
  mockAuth.status = 'signOut'
  view.rerender(<AuthInitializer />)
  mockAuth.status = 'signIn'
  view.rerender(<AuthInitializer />)
  expect(storyPromptService.shouldPrompt).toHaveBeenCalledTimes(1)
})

test('彈窗透過 Portal 顯示，開啟時不聚焦輸入框，Esc 可關閉', async () => {
  const onClose = jest.fn()
  const onSkip = jest.fn()
  const { container } = render(
    <StoryPromptModal biography={{}} isOpen onClose={onClose} onSkip={onSkip} onSave={jest.fn()} />
  )
  const dialog = await screen.findByRole('dialog')
  expect(container.contains(dialog)).toBe(false)
  expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 }))
  fireEvent.keyDown(dialog, { key: 'Escape' })
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(onSkip).toHaveBeenCalledWith('climbing_trip')
})
