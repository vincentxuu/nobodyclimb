import { getRequestConfig } from 'next-intl/server'
// 訊息檔已依模組拆分至 messages/{locale}/{module}.json，由各語系的 index.ts 合併。
// 新增模組後重跑：node scripts/i18n/split-messages.mjs
import enMessages from '../../messages/en'
import jaMessages from '../../messages/ja'
import koMessages from '../../messages/ko'
import zhMessages from '../../messages/zh'
import zhCNMessages from '../../messages/zh-CN'
import { routing } from './routing'

const messagesByLocale = {
  zh: zhMessages,
  'zh-CN': zhCNMessages,
  en: enMessages,
  ja: jaMessages,
  ko: koMessages,
} as const

export default getRequestConfig(async ({ requestLocale }) => {
  let locale = await requestLocale

  // 確保 locale 有效，否則使用預設語言
  if (!locale || !routing.locales.includes(locale as (typeof routing.locales)[number])) {
    locale = routing.defaultLocale
  }

  return {
    locale,
    messages: messagesByLocale[locale as keyof typeof messagesByLocale],
  }
})
