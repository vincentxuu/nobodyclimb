import { AUTH_KEYS } from '@nobodyclimb/constants'
import { getAccessToken } from '@/lib/utils/tokenStorage'
import { watchAccountChange } from '../account-change'

jest.mock('@/lib/utils/tokenStorage', () => ({ getAccessToken: jest.fn() }))
const token = (sub: string, version = 1) =>
  'test.' + btoa(JSON.stringify({ sub, version })) + '.signature'
const read = jest.mocked(getAccessToken)
const invalidate = jest.fn()
const storage = (key: string | null = `ls_${AUTH_KEYS.ACCESS_TOKEN}`) =>
  window.dispatchEvent(new StorageEvent('storage', { key }))
let stop: () => void
beforeEach(() => {
  jest.clearAllMocks()
  read.mockReturnValue(token('A'))
  stop = watchAccountChange(() => 'A', invalidate)
})
afterEach(() => stop())

it.each([
  undefined,
  token('B'),
  'invalid',
])('另一頁登出、換人或憑證無法辨認時只清一次 %s', (value) => {
  read.mockReturnValue(value)
  storage()
  window.dispatchEvent(new Event('focus'))
  expect(invalidate).toHaveBeenCalledTimes(1)
})
it('同帳號更新憑證與較晚送達的舊事件不清掉編輯', () => {
  read.mockReturnValue(token('A', 2))
  storage()
  window.dispatchEvent(new Event('pageshow'))
  expect(invalidate).not.toHaveBeenCalled()
})
it('其他儲存鍵不觸發，清空儲存空間會重查', () => {
  read.mockReturnValue(undefined)
  storage('theme')
  expect(invalidate).not.toHaveBeenCalled()
  storage(null)
  expect(invalidate).toHaveBeenCalledTimes(1)
})
it.each(['focus', 'pageshow', 'visibilitychange'])('儲存事件缺席時 %s 也能發現換人', (event) => {
  read.mockReturnValue(token('B'))
  const target = event === 'visibilitychange' ? document : window
  target.dispatchEvent(new Event(event))
  expect(invalidate).toHaveBeenCalledTimes(1)
})
it('等待本人資料回來期間已換人，掛載即清除', () => {
  stop()
  read.mockReturnValue(token('B'))
  stop = watchAccountChange(() => 'A', invalidate)
  expect(invalidate).toHaveBeenCalledTimes(1)
})
it('卸載後不再處理事件，沒有已登入用戶時不重載', () => {
  stop()
  read.mockReturnValue(token('B'))
  storage()
  window.dispatchEvent(new Event('focus'))
  document.dispatchEvent(new Event('visibilitychange'))
  stop = watchAccountChange(() => undefined, invalidate)
  storage()
  expect(invalidate).not.toHaveBeenCalled()
})

it.each(['/chat', '/en/chat/'])('切換時清除 %s 的舊對話與展開參數，保留其他參數', (path) => {
  window.history.replaceState(null, '', path + '?session=a&expand=card&lang=en')
  read.mockReturnValue(token('B'))
  storage()
  expect(window.location.pathname).toBe(path)
  expect(window.location.search).toBe('?lang=en&new=1')
})
it('其他頁的同名參數不變', () => {
  window.history.replaceState(null, '', '/profile?session=course')
  read.mockReturnValue(undefined)
  storage()
  expect(window.location.search).toBe('?session=course')
})
