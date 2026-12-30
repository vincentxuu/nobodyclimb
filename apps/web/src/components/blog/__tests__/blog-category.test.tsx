jest.unmock('next-intl')

import { act, fireEvent, render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import BlogPage from '@/app/[locale]/blog/page'
import apiClient from '@/lib/api/client'
import blog from '../../../../messages/en/blog.json'
import common from '../../../../messages/en/common.json'

const mockPush = jest.fn()
let mockCategory = 'travel'
jest.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams({ category: mockCategory }),
  useRouter: () => ({ push: mockPush }),
  usePathname: () => '/en/blog',
}))
jest.mock('next/image', () => ({ __esModule: true, default: () => null }))
jest.mock('@/lib/api/client', () => ({ __esModule: true, default: { get: jest.fn() } }))
const get = jest.mocked(apiClient.get)

function page() {
  return (
    <NextIntlClientProvider locale="en" messages={{ ...blog, ...common }} timeZone="Asia/Taipei">
      <BlogPage />
    </NextIntlClientProvider>
  )
}

function posts(category: string, title: string) {
  return {
    data: {
      success: true,
      data: [
        {
          id: title,
          category,
          title,
          content: 'article',
          cover_image: '/test.png',
          created_at: '2026-01-01',
        },
      ],
      pagination: { total_pages: 2 },
    },
  }
}

describe('首頁文章分類入口', () => {
  it('分類在分頁前送往 API，切換時保留語系，舊分類的下一頁不覆蓋結果', async () => {
    let finish!: (result: ReturnType<typeof posts>) => void
    const pending = new Promise<ReturnType<typeof posts>>((resolve) => {
      finish = resolve
    })
    get
      .mockResolvedValueOnce(posts('travel', 'Climbing in Taiwan'))
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce(posts('gear', 'Climbing shoes'))
    const { rerender } = render(page())
    expect(await screen.findByRole('heading', { name: 'Climbing in Taiwan' })).toBeInTheDocument()
    expect(get).toHaveBeenNthCalledWith(1, '/posts', {
      params: { page: 1, limit: 9, category: 'travel', lang: 'en' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Load More' }))
    expect(get).toHaveBeenNthCalledWith(2, '/posts', {
      params: { page: 2, limit: 9, category: 'travel', lang: 'en' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Gear' }))
    expect(mockPush).toHaveBeenCalledWith('/en/blog?category=gear')
    mockCategory = 'gear'
    rerender(page())
    expect(await screen.findByRole('heading', { name: 'Climbing shoes' })).toBeInTheDocument()
    expect(get).toHaveBeenNthCalledWith(3, '/posts', {
      params: { page: 1, limit: 9, category: 'gear', lang: 'en' },
    })
    await act(async () => {
      finish(posts('travel', 'Late response'))
      await pending
    })
    expect(screen.queryByText('Late response')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Climbing shoes' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Load More' })).toBeEnabled()
    expect(get).toHaveBeenCalledTimes(3)
  })
})
