import { fireEvent, render, screen } from '@testing-library/react-native'
import { useColorScheme } from 'react-native'
import { AssistantSection } from '../AssistantSection'

const mockPush = jest.fn()
let mockStatus = 'signIn'
jest.mock('@/store/authStore', () => ({
  useAuthStore: (select: (state: { status: string }) => string) => select({ status: mockStatus }),
}))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }))
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({
  __esModule: true,
  default: jest.fn(() => 'light'),
}))

afterEach(() => {
  mockStatus = 'signIn'
  jest.clearAllMocks()
})

it.each([
  'light',
  'dark',
] as const)('顯示七個情境與獨立的傷害防護文章捷徑，不包含 PT 後台（%s）', (scheme) => {
  jest.mocked(useColorScheme).mockReturnValue(scheme)
  render(<AssistantSection />)
  expect(screen.getByRole('header', { name: '攀岩助理' })).toBeTruthy()
  expect(screen.getAllByRole('link').map((link) => link.props.accessibilityLabel)).toEqual([
    '我的攀岩',
    '岩場與路線',
    '出攀規劃',
    '訓練與恢復',
    '裝備',
    '學習',
    '社群與活動',
    '受傷了',
  ])
  expect(screen.getByText('閱讀傷害防護文章')).toBeTruthy()
  expect(screen.queryByText(/PT|治療師/)).toBeNull()
})
it.each([
  ['我的攀岩', '/profile/ascents'],
  ['岩場與路線', '/crag'],
  ['出攀規劃', '/blog?category=travel'],
  ['訓練與恢復', '/blog?category=training'],
  ['裝備', '/blog?category=gear'],
  ['學習', '/blog?category=beginner'],
  ['社群與活動', '/blog?category=events'],
  ['受傷了', '/blog?category=injury'],
])('%s 保留完整的 Expo 路徑與分類', (name, href) => {
  render(<AssistantSection />)
  fireEvent.press(screen.getByRole('link', { name }))
  expect(mockPush).toHaveBeenCalledTimes(1)
  expect(mockPush).toHaveBeenCalledWith(href)
})

it('訪客先登入才能查看自己的紀錄，公開內容仍可直接開啟', () => {
  mockStatus = 'signOut'
  render(<AssistantSection />)
  expect(screen.getByText('登入後查看與新增攀登紀錄')).toBeTruthy()
  fireEvent.press(screen.getByRole('link', { name: '我的攀岩' }))
  expect(mockPush).toHaveBeenLastCalledWith('/auth/login?returnTo=ascents')
  fireEvent.press(screen.getByRole('link', { name: '受傷了' }))
  expect(mockPush).toHaveBeenLastCalledWith('/blog?category=injury')
})

it('確認登入狀態期間只暫停我的攀岩，完成後可直接開啟紀錄', () => {
  mockStatus = 'idle'
  const { rerender } = render(<AssistantSection />)
  const link = screen.getByRole('link', { name: '我的攀岩' })
  expect(link).toBeDisabled()
  fireEvent.press(link)
  expect(mockPush).not.toHaveBeenCalled()
  fireEvent.press(screen.getByRole('link', { name: '岩場與路線' }))
  expect(mockPush).toHaveBeenLastCalledWith('/crag')
  mockStatus = 'signIn'
  rerender(<AssistantSection />)
  fireEvent.press(screen.getByRole('link', { name: '我的攀岩' }))
  expect(mockPush).toHaveBeenLastCalledWith('/profile/ascents')
})
