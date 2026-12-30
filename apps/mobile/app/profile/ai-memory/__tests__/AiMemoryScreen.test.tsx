import { fireEvent, render, waitFor } from '@testing-library/react-native'
import AiMemoryScreen from '../index'

jest.mock('@/lib/hooks/useAiMemory', () => ({
  useAiMemory: jest.fn(),
  useAiMemorySource: jest.fn(),
  memoryOwner: () => mockOwner,
  useUpdateAiMemory: jest.fn(),
  useDeleteAiMemory: jest.fn(),
}))
const mockQueryClient = { removeQueries: jest.fn() }
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => mockQueryClient }))
let mockOwner = 'alice'
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign(() => mockOwner, { getState: () => ({}) }),
}))
jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn() }),
}))
jest.mock('@/components/ui/Toast', () => ({
  useToast: () => ({ show: mockToastShow }),
}))

const mockToastShow = jest.fn()

import {
  useAiMemory,
  useAiMemorySource,
  useDeleteAiMemory,
  useUpdateAiMemory,
} from '@/lib/hooks/useAiMemory'

const MOCK_MEMORIES = [
  {
    id: '1',
    user_id: 'alice',
    editable: true,
    revision: 2,
    memory_key: 'climbing_level',
    memory_type: 'fact',
    content: '5.10a',
    updated_at: new Date().toISOString(),
  },
  {
    id: '2',
    user_id: 'alice',
    editable: false,
    revision: 3,
    memory_key: 'preferred_region',
    memory_type: 'preference',
    content: '龍洞',
    updated_at: new Date().toISOString(),
  },
]

describe('AiMemoryScreen', () => {
  const mockRemove = jest.fn()
  const mockUpdate = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    mockOwner = 'alice'
    mockRemove.mockImplementation((_, options) => options.onSuccess())
    mockUpdate.mockImplementation((_, options) => options.onSuccess())
    ;(useUpdateAiMemory as jest.Mock).mockReturnValue({ mutate: mockUpdate, isPending: false })
    ;(useDeleteAiMemory as jest.Mock).mockReturnValue({
      mutate: mockRemove,
      isPending: false,
    })
  })

  describe.each(['來源', '修正', '刪除'])('記憶%s', (operation) => {
    it.each([401, 403])('收到 %i 隱藏私人清單、關閉編輯並清除該帳號兩種快取', async (status) => {
      const memory = { ...MOCK_MEMORIES[0], source_message_id: 'msg' }
      ;(useAiMemory as jest.Mock).mockReturnValue({ data: [memory] })
      const error = { response: { status } }
      const view = render(<AiMemoryScreen />)
      if (operation === '來源') {
        ;(useAiMemorySource as jest.Mock).mockReturnValue({ error })
        fireEvent.press(view.getByText('查看來源訊息'))
      } else if (operation === '修正') {
        mockUpdate.mockImplementationOnce((_, options) => options.onError(error))
        fireEvent.press(view.getByText('修正'))
        fireEvent.changeText(view.getByLabelText('修正攀岩程度'), '私人草稿')
        fireEvent.press(view.getByText('儲存修正'))
      } else {
        mockRemove.mockImplementationOnce((_, options) => options.onError(error))
        fireEvent.press(view.getByTestId('delete-btn'))
        fireEvent.press(view.getByText('刪除'))
      }
      await waitFor(() => expect(mockQueryClient.removeQueries).toHaveBeenCalledTimes(2))
      expect(mockQueryClient.removeQueries).toHaveBeenCalledWith({
        queryKey: ['ai-memory', 'alice'],
      })
      expect(mockQueryClient.removeQueries).toHaveBeenCalledWith({
        queryKey: ['ai-memory-source', 'alice'],
      })
      expect(view.queryByLabelText('修正攀岩程度')).toBeNull()
      expect(view.queryByText('確定刪除此記憶？')).toBeNull()
      expect(view.queryByText('5.10a')).toBeNull()
      fireEvent.press(view.getByText('重新載入'))
      expect(view.getByText('5.10a')).toBeTruthy()
    })
  })

  it('renders loading state', () => {
    ;(useAiMemory as jest.Mock).mockReturnValue({
      data: undefined,
      isLoading: true,
      isError: false,
    })
    const { getByTestId } = render(<AiMemoryScreen />)
    expect(getByTestId('loading-spinner')).toBeTruthy()
  })

  it('renders memories list', () => {
    ;(useAiMemory as jest.Mock).mockReturnValue({
      data: MOCK_MEMORIES,
      isLoading: false,
      isError: false,
    })
    const { getByText } = render(<AiMemoryScreen />)
    expect(getByText('攀岩程度')).toBeTruthy()
    expect(getByText('5.10a')).toBeTruthy()
    expect(getByText('偏好地區')).toBeTruthy()
    expect(getByText('龍洞')).toBeTruthy()
  })

  it('renders empty state when no memories', () => {
    ;(useAiMemory as jest.Mock).mockReturnValue({ data: [], isLoading: false, isError: false })
    const { getByText } = render(<AiMemoryScreen />)
    expect(getByText('AI 會在你提問後自動學習你的偏好，目前尚無記憶')).toBeTruthy()
  })

  it('renders error state when query fails', () => {
    ;(useAiMemory as jest.Mock).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
    })
    const { getByText } = render(<AiMemoryScreen />)
    expect(getByText('載入失敗，請稍後再試')).toBeTruthy()
  })

  it('shows confirm dialog when delete button pressed', () => {
    ;(useAiMemory as jest.Mock).mockReturnValue({
      data: MOCK_MEMORIES,
      isLoading: false,
      isError: false,
    })
    const { getAllByTestId, getByText } = render(<AiMemoryScreen />)
    fireEvent.press(getAllByTestId('delete-btn')[0])
    expect(getByText('確定刪除此記憶？')).toBeTruthy()
  })

  it('calls deleteMemory on confirm and shows success toast', async () => {
    ;(useAiMemory as jest.Mock).mockReturnValue({
      data: MOCK_MEMORIES,
      isLoading: false,
      isError: false,
    })
    const { getAllByTestId, getByText } = render(<AiMemoryScreen />)
    fireEvent.press(getAllByTestId('delete-btn')[0])
    fireEvent.press(getByText('刪除'))
    await waitFor(() =>
      expect(mockRemove).toHaveBeenCalledWith({ memory: MOCK_MEMORIES[0] }, expect.anything())
    )
    await waitFor(() =>
      expect(mockToastShow).toHaveBeenCalledWith({ message: '記憶已刪除', variant: 'success' })
    )
  })

  it('shows error toast when delete fails', async () => {
    mockRemove.mockImplementationOnce((_, options) => options.onError(new Error('Network error')))
    ;(useAiMemory as jest.Mock).mockReturnValue({
      data: MOCK_MEMORIES,
      isLoading: false,
      isError: false,
    })
    const { getAllByTestId, getByText } = render(<AiMemoryScreen />)
    fireEvent.press(getAllByTestId('delete-btn')[0])
    fireEvent.press(getByText('刪除'))
    await waitFor(() =>
      expect(mockToastShow).toHaveBeenCalledWith({
        message: '刪除失敗，請稍後再試',
        variant: 'error',
      })
    )
  })

  it('only edits allowed memories and rejects blank input before saving', () => {
    ;(useAiMemory as jest.Mock).mockReturnValue({ data: MOCK_MEMORIES })
    const screen = render(<AiMemoryScreen />)
    fireEvent.press(screen.getByText('修正'))
    const input = screen.getByLabelText('修正攀岩程度')
    expect(input.props.value).toBe('5.10a')
    expect(input.props.maxLength).toBe(100)
    fireEvent.changeText(input, ' ')
    fireEvent.press(screen.getByText('儲存修正'))
    expect(mockUpdate).not.toHaveBeenCalled()
    fireEvent.changeText(input, ' V3 ')
    fireEvent.press(screen.getByText('儲存修正'))
    expect(mockUpdate).toHaveBeenCalledWith(
      { memory: MOCK_MEMORIES[0], content: 'V3' },
      expect.anything()
    )
    expect(mockToastShow).toHaveBeenCalledWith({ message: '記憶已修正', variant: 'success' })
    expect(screen.queryByLabelText('修正攀岩程度')).toBeNull()
  })

  it('keeps input for a validation error, closes it on a conflict', () => {
    ;(useAiMemory as jest.Mock).mockReturnValue({ data: MOCK_MEMORIES })
    mockUpdate.mockImplementationOnce((_, options) =>
      options.onError({ response: { status: 400 } })
    )
    mockUpdate.mockImplementationOnce((_, options) =>
      options.onError({ response: { status: 409 } })
    )
    const screen = render(<AiMemoryScreen />)
    fireEvent.press(screen.getByText('修正'))
    fireEvent.changeText(screen.getByLabelText('修正攀岩程度'), 'V5')
    fireEvent.press(screen.getByText('儲存修正'))
    expect(screen.getByDisplayValue('V5')).toBeTruthy()
    fireEvent.press(screen.getByText('儲存修正'))
    expect(screen.queryByLabelText('修正攀岩程度')).toBeNull()
    expect(mockToastShow).toHaveBeenLastCalledWith({
      message: expect.stringContaining('最新內容'),
      variant: 'error',
    })
  })

  it('drops unsaved content on cancel and account changes', () => {
    ;(useAiMemory as jest.Mock).mockReturnValue({ data: MOCK_MEMORIES })
    const screen = render(<AiMemoryScreen />)
    fireEvent.press(screen.getByText('修正'))
    fireEvent.changeText(screen.getByLabelText('修正攀岩程度'), 'V6')
    fireEvent.press(screen.getByText('取消'))
    fireEvent.press(screen.getByText('修正'))
    expect(screen.getByDisplayValue('5.10a')).toBeTruthy()
    fireEvent.changeText(screen.getByLabelText('修正攀岩程度'), 'V6')
    mockOwner = 'bob'
    ;(useAiMemory as jest.Mock).mockReturnValue({
      data: [{ ...MOCK_MEMORIES[0], user_id: 'bob', content: 'V2' }],
    })
    screen.rerender(<AiMemoryScreen />)
    expect(screen.queryByDisplayValue('V6')).toBeNull()
    expect(screen.getByText('V2')).toBeTruthy()
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('loads original message on demand, hides it on collapse, revision or account changes', () => {
    const row = { ...MOCK_MEMORIES[0], source_message_id: 'm1' }
    ;(useAiMemory as jest.Mock).mockReturnValue({ data: [row, MOCK_MEMORIES[1]] })
    ;(useAiMemorySource as jest.Mock).mockReturnValue({ data: { content: '我目前爬到 5.10a' } })
    const screen = render(<AiMemoryScreen />)
    expect(useAiMemorySource).not.toHaveBeenCalled()
    fireEvent.press(screen.getByText('查看來源訊息'))
    expect(screen.getByText('我目前爬到 5.10a')).toBeTruthy()
    fireEvent.press(screen.getByText('收起來源訊息'))
    expect(screen.queryByText('我目前爬到 5.10a')).toBeNull()
    fireEvent.press(screen.getByText('查看來源訊息'))
    ;(useAiMemory as jest.Mock).mockReturnValue({ data: [{ ...row, revision: 3 }] })
    screen.rerender(<AiMemoryScreen />)
    expect(screen.queryByText('我目前爬到 5.10a')).toBeNull()
    fireEvent.press(screen.getByText('查看來源訊息'))
    mockOwner = 'bob'
    ;(useAiMemory as jest.Mock).mockReturnValue({ data: [{ ...row, revision: 3, user_id: 'bob' }] })
    screen.rerender(<AiMemoryScreen />)
    expect(screen.queryByText('我目前爬到 5.10a')).toBeNull()
  })

  it.each([
    [404, '已找不到這則來源訊息'],
    [409, '記憶已變更，請查看最新內容'],
    [500, '無法載入來源訊息，請稍後再試'],
  ])('does not show cached content on error %s', (status, message) => {
    ;(useAiMemory as jest.Mock).mockReturnValue({
      data: [{ ...MOCK_MEMORIES[0], source_message_id: 'm1' }],
    })
    ;(useAiMemorySource as jest.Mock).mockReturnValue({
      data: { content: '舊訊息' },
      error: { response: { status } },
    })
    const screen = render(<AiMemoryScreen />)
    fireEvent.press(screen.getByText('查看來源訊息'))
    expect(screen.getByText(String(message))).toBeTruthy()
    expect(screen.queryByText('舊訊息')).toBeNull()
  })
})
