import { act, render, screen } from '@testing-library/react'
import { BiographySection } from '@/components/home/biography-section'
import { BiographyList } from '../biography-list'

const mockList = jest.fn()
const mockFeatured = jest.fn()
let mockViewer = 'alice'
jest.mock('@/lib/api/services', () => ({
  biographyService: {
    getBiographies: (...args: unknown[]) => mockList(...args),
    getFeaturedBiographies: (...args: unknown[]) => mockFeatured(...args),
  },
}))
jest.mock('@/lib/hooks/useBiographyQuestions', () => ({ useBiographyQuestionText: () => ({}) }))
jest.mock('@/lib/hooks/useBiographyTagText', () => ({ useBiographyTagText: () => ({}) }))
jest.mock('@/store/authStore', () => ({ useAuthStore: () => ({ user: { id: mockViewer } }) }))
jest.mock('@/components/ui/button', () => ({ Button: () => null }))
jest.mock('next/image', () => () => null)
const keys = ['nobodyclimb_home_biographies', 'nobodyclimb_biography_list']
const result = {
  success: true,
  data: [{ name: 'STALE', id: 'abc', slug: 'abc', visibility: 'public' }],
  pagination: { total: 1, page: 1, total_pages: 1 },
}
beforeEach(() => {
  mockViewer = 'alice'
  jest.clearAllMocks()
  jest.useFakeTimers()
  for (const key of keys)
    localStorage.setItem(key, JSON.stringify({ ...result, timestamp: Date.now() }))
})
afterEach(() => {
  jest.useRealTimers()
  localStorage.clear()
})
const advance = async () =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(310)
  })
it('首頁及列表即使 API 無資料也不回退到舊快取', async () => {
  mockFeatured.mockResolvedValue({ success: false })
  mockList.mockResolvedValue({ success: false })
  render(
    <>
      <BiographySection />
      <BiographyList searchTerm="" />
    </>
  )
  await advance()
  expect(mockFeatured).toHaveBeenCalled()
  expect(mockList).toHaveBeenCalled()
  expect(screen.queryByText('STALE')).toBeNull()
  for (const key of keys) expect(localStorage.getItem(key)).toBeNull()
})
it('新資料只在本次顯示，換帳號立即清除上一位的內容', async () => {
  mockList.mockResolvedValueOnce(result).mockResolvedValueOnce({ ...result, data: [] })
  const view = render(<BiographyList searchTerm="" />)
  await advance()
  expect(screen.getByText('STALE')).toBeInTheDocument()
  expect(localStorage.getItem(keys[1])).toBeNull()
  mockViewer = 'bob'
  view.rerender(<BiographyList searchTerm="" />)
  expect(screen.queryByText('STALE')).toBeNull()
  await advance()
  expect(mockList).toHaveBeenCalledTimes(2)
})
it('首頁保留當下公開的人物誌，忽略非公開項目', async () => {
  mockFeatured.mockResolvedValue({
    success: true,
    data: [
      { ...result.data[0], name: 'FRESH' },
      { ...result.data[0], name: 'SECRET', id: 'secret', visibility: 'private' },
    ],
  })
  render(<BiographySection />)
  await advance()
  expect(screen.getByText('FRESH')).toBeInTheDocument()
  expect(screen.queryByText('SECRET')).toBeNull()
  expect(localStorage.getItem(keys[0])).toBeNull()
})
it('切換帳號後才完成的列表請求不得更新目前的畫面或總數', async () => {
  let resolveOld!: (value: typeof result) => void
  mockList
    .mockReturnValueOnce(
      new Promise((resolve) => {
        resolveOld = resolve
      })
    )
    .mockResolvedValueOnce({ ...result, data: [], pagination: { ...result.pagination, total: 0 } })
  const onTotal = jest.fn()
  const view = render(<BiographyList searchTerm="" onTotalChange={onTotal} />)
  await advance()
  mockViewer = 'bob'
  view.rerender(<BiographyList searchTerm="" onTotalChange={onTotal} />)
  await advance()
  await act(async () => resolveOld(result))
  expect(screen.queryByText('STALE')).toBeNull()
  expect(onTotal.mock.calls).toEqual([[0, false]])
})
