import { generateMetadata } from '@/app/[locale]/biography/profile/[slug]/page'

const mockGet = jest.fn()
const mockFetch = jest.fn()
jest.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: () => ({
    env: { CACHE: { get: mockGet }, BACKEND_API: { fetch: mockFetch } },
  }),
}))
jest.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
jest.mock('@/app/[locale]/biography/profile/[slug]/ProfileClient', () => () => null)
const metadata = () =>
  generateMetadata({ params: Promise.resolve({ slug: 'climber', locale: 'zh' }) })
const originalRequest = global.Request
beforeAll(() => {
  Object.defineProperty(global, 'Request', {
    writable: true,
    configurable: true,
    value: class {
      constructor(public url: string) {}
    },
  })
})
afterAll(() => {
  global.Request = originalRequest
})
beforeEach(() => {
  jest.clearAllMocks()
  mockGet.mockResolvedValue({ name: 'STALE' })
})
it.each([
  'private',
  'community',
  'anonymous',
  undefined,
])('非公開人物誌 %s 不會把姓名寫入中繼資料', async (visibility) => {
  mockFetch.mockResolvedValue({
    ok: true,
    json: async () => ({ success: true, data: { name: 'SECRET', visibility } }),
  })
  expect(await metadata()).toMatchObject({
    title: 'metaFallbackTitle',
    description: 'metaFallbackDesc',
  })
  expect(mockGet).not.toHaveBeenCalled()
})
it('公開時顯示最新名稱，改私密後重新查證，讀取失敗也不使用舊 KV', async () => {
  mockFetch
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ success: true, data: { name: 'FRESH', visibility: 'public' } }),
    })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ success: false }) })
  expect((await metadata()).title).toBe('FRESH')
  expect((await metadata()).title).toBe('metaFallbackTitle')
  expect(mockFetch).toHaveBeenCalledTimes(2)
  expect(mockFetch.mock.calls[0][0].url).toBe('https://internal/api/v1/biographies/slug/climber')
  expect(mockGet).not.toHaveBeenCalled()
})
