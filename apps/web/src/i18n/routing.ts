import { defineRouting } from 'next-intl/routing'

export const routing = defineRouting({
  locales: ['zh', 'zh-CN', 'en', 'ja', 'ko'],
  defaultLocale: 'zh',
  localePrefix: 'as-needed',
})
