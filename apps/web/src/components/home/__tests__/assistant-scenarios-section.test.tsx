jest.unmock('next-intl')

import { ASSISTANT_INJURY_SHORTCUT, ASSISTANT_SCENARIOS } from '@nobodyclimb/constants'
import { render, screen, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import en from '../../../../messages/en/home.json'
import ja from '../../../../messages/ja/home.json'
import ko from '../../../../messages/ko/home.json'
import zh from '../../../../messages/zh/home.json'
import zhCN from '../../../../messages/zh-CN/home.json'
import { AssistantScenariosSection } from '../assistant-scenarios-section'

describe('攀岩助理首頁', () => {
  it.each(
    Object.entries({ zh, 'zh-CN': zhCN, en, ja, ko })
  )('%s 的七個情境連結與獨立受傷捷徑', (locale, messages) => {
    render(
      <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Taipei">
        <AssistantScenariosSection />
      </NextIntlClientProvider>
    )
    const labels = messages.HomePage.assistant
    const prefix = locale === 'zh' ? '' : '/' + locale
    const navigation = within(screen.getByRole('navigation', { name: labels.title }))
    const scenarios = within(navigation.getByRole('list'))
    expect(scenarios.getAllByRole('listitem')).toHaveLength(7)
    expect(navigation.getAllByRole('link')).toHaveLength(8)
    for (const item of ASSISTANT_SCENARIOS) {
      const { label, description } = locale === 'zh' ? item : labels[item.id]
      expect(scenarios.getByRole('link', { name: label + ' ' + description })).toHaveAttribute(
        'href',
        prefix + item.href
      )
    }
    const { label, description } = locale === 'zh' ? ASSISTANT_INJURY_SHORTCUT : labels.injury
    const shortcut = navigation.getByRole('link', { name: label + ' ' + description })
    expect(shortcut).toHaveAttribute('href', prefix + ASSISTANT_INJURY_SHORTCUT.href)
    expect(shortcut.closest('ul')).toBeNull()
  })
})
