jest.unmock('next-intl')
jest.mock('next/navigation', () => ({ usePathname: () => window.location.pathname }))

import { render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { routing } from '@/i18n/routing'
import { SiteChrome } from '../site-chrome'

function show(locale: (typeof routing.locales)[number], path: string) {
  const prefix = locale === routing.defaultLocale ? '' : `/${locale}`
  window.history.replaceState(null, '', prefix + path)
  render(
    <NextIntlClientProvider locale={locale} messages={{}} timeZone="Asia/Taipei">
      <SiteChrome
        navbar={<nav />}
        footer={<footer />}
        extras={<button type="button">聊天浮鈕</button>}
      >
        頁面內容
      </SiteChrome>
    </NextIntlClientProvider>
  )
  expect(screen.getByRole('main')).toHaveTextContent('頁面內容')
}

afterEach(() => {
  window.history.replaceState(null, '', '/')
})

describe.each(routing.locales)('%s', (locale) => {
  it.each(['/chat?new=1', '/admin/ai/settings'])('%s 全頁不重複掛載導覽及聊天浮鈕', (path) => {
    show(locale, path)
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})

it.each(['/profile/goals', '/chatbot', '/administrator'])('%s 保留前台導覽及聊天浮鈕', (path) => {
  show('zh-CN', path)
  expect(screen.getByRole('navigation')).toBeInTheDocument()
  expect(screen.getByRole('contentinfo')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '聊天浮鈕' })).toBeInTheDocument()
})
