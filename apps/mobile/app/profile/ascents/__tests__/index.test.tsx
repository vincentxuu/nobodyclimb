import { fireEvent, render, waitFor } from '@testing-library/react-native'
import AscentsPage from '../index'

const mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false }
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign((select: Function) => select(mockAuth), { getState: () => mockAuth }),
}))
let mockHasRecord = false
beforeEach(() => {
  mockAuth.user.id = 'alice'
  mockHasRecord = false
})
jest.mock('@/components/ui/Toast', () => ({
  useToast: () => ({ show: jest.fn() }),
}))

jest.mock('@/lib/hooks/useAscents', () => ({
  ascentOwner: (state: typeof mockAuth) => state.user.id,
  useMyAscents: () => ({
    data: {
      ascents:
        mockHasRecord && mockAuth.user.id === 'alice'
          ? [
              {
                id: 'r',
                ascent_type: 'flash',
                route_name: '私人路線',
                crag_name: '岩場',
                ascent_date: '2026-01-01',
                notes: '私人文字',
              },
            ]
          : [],
      total: 11,
      total_pages: 2,
      page: 1,
      limit: 10,
    },
    isLoading: false,
    refetch: jest.fn(),
  }),
  useMyAscentStats: () => ({
    data: { total: 5, unique_routes: 4, unique_crags: 2, highest_grade: '5.11a' },
    isLoading: false,
  }),
  useUpdateAscent: () => ({ mutate: jest.fn(), isPending: false }),
  useDeleteAscent: () => ({ mutate: jest.fn(), isPending: false }),
}))

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
}))

describe('AscentsPage', () => {
  it('renders page title', async () => {
    const { getByText } = render(<AscentsPage />)
    await waitFor(() => expect(getByText('攀登記錄')).toBeTruthy())
  })

  it('renders 4 stat cards', async () => {
    const { getByText } = render(<AscentsPage />)
    await waitFor(() => {
      expect(getByText('5')).toBeTruthy()
      expect(getByText('4')).toBeTruthy()
      expect(getByText('2')).toBeTruthy()
      expect(getByText('5.11a')).toBeTruthy()
    })
  })

  it('renders empty state when no ascents', async () => {
    const { getByText } = render(<AscentsPage />)
    await waitFor(() => expect(getByText('尚無攀登記錄')).toBeTruthy())
  })

  it('renders FAB button for new record', async () => {
    const { getByTestId } = render(<AscentsPage />)
    await waitFor(() => expect(getByTestId('fab-new-ascent')).toBeTruthy())
  })
})

it.each(['edit', 'delete'])('帳號切換會卸載舊帳號的 %s 對話框', (action) => {
  mockHasRecord = true
  const v = render(<AscentsPage />)
  expect(v.getByText('共 11 筆記錄')).toBeTruthy()
  expect(v.getByText('1 / 2')).toBeTruthy()
  fireEvent.press(v.getByTestId('ascent-card-' + action))
  if (action === 'edit') expect(v.getByDisplayValue('私人文字')).toBeTruthy()
  else expect(v.getByText('刪除記錄')).toBeTruthy()
  mockAuth.user.id = 'bob'
  v.rerender(<AscentsPage />)
  expect(v.queryByDisplayValue('私人文字')).toBeNull()
  expect(v.queryByText('刪除記錄')).toBeNull()
  expect(v.getByText('尚無攀登記錄')).toBeTruthy()
})
