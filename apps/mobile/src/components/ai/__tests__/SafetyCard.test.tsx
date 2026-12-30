import { SAFETY_LINKS, type SafetyNotice } from '@nobodyclimb/types'
import { fireEvent, render, screen } from '@testing-library/react-native'
import { Linking } from 'react-native'
import { SafetyCard } from '../SafetyCard'

const notice: SafetyNotice = {
  level: 'emergency',
  message: '測試提醒',
  links: [
    { href: SAFETY_LINKS.emergency, label: '撥打 119' },
    { href: SAFETY_LINKS.mentalHealth, label: '查看資源' },
  ],
}
afterEach(() => jest.restoreAllMocks())

it('僅在使用者點擊時開啟通過驗證的連結', () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
  render(<SafetyCard notice={notice} />)
  expect(screen.getByText('緊急協助')).toBeTruthy()
  expect(screen.getByText(notice.message)).toBeTruthy()
  expect(open).not.toHaveBeenCalled()
  for (const { href, label } of notice.links) {
    fireEvent.press(screen.getByText(label))
    expect(open).toHaveBeenLastCalledWith(href)
  }
})
it('不顯示未允許的連結', () => {
  render(<SafetyCard notice={{ ...notice, links: [{ href: 'tel:123', label: '未核准' }] }} />)
  expect(screen.queryByText('未核准')).toBeNull()
  expect(screen.getByText(notice.message)).toBeTruthy()
})
it('裝置無法撥號時顯示錯誤且保留提示', async () => {
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('unavailable'))
  render(<SafetyCard notice={notice} />)
  fireEvent.press(screen.getByText('撥打 119'))
  expect(await screen.findByText(/此裝置無法開啟連結/)).toBeTruthy()
  expect(screen.getByText(notice.message)).toBeTruthy()
})
