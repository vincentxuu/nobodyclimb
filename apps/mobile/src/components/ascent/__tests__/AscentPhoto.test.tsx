import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, renderHook, waitFor } from '@testing-library/react-native'
import { manipulateAsync } from 'expo-image-manipulator'
import { apiClient } from '@/lib/api'
import { readAscentPhoto, useAscentPhotoUpload } from '@/lib/hooks/useAscentPhoto'
import { useRoutePhotos } from '@/lib/hooks/useRoutePhotos'
import { AscentPhoto } from '../AscentPhoto'

const ref = '/ascents/photos/' + 'a'.repeat(32)
const mockAuth = { status: 'signIn', user: { id: 'alice' }, isLoading: false }
const mockRemove = jest.fn()
const mockSizes = new Map<string, number>()
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign((selector: Function) => selector(mockAuth), {
    getState: () => mockAuth,
  }),
}))
jest.mock('@/lib/api', () => ({ apiClient: { get: jest.fn(), post: jest.fn() } }))
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: jest.fn(),
  SaveFormat: { JPEG: 'jpeg' },
}))
jest.mock('expo-file-system', () => ({
  File: class {
    uri: string
    constructor(uri: string) {
      this.uri = uri
    }
    exists = true
    get size() {
      return mockSizes.get(this.uri) ?? 50
    }
    delete() {
      mockRemove(this.uri)
    }
  },
}))
jest.mock('expo-image', () => ({
  Image: (props: object) => {
    const { View } = require('react-native')
    return <View testID="picture" {...props} />
  },
}))
const post = apiClient.post as jest.Mock
const get = apiClient.get as jest.Mock
const encode = manipulateAsync as jest.Mock
const reader = global.FileReader
beforeEach(() => {
  jest.resetAllMocks()
  mockSizes.clear()
  Object.assign(mockAuth, { status: 'signIn', user: { id: 'alice' }, isLoading: false })
  global.FileReader = class {
    result = ''
    onload = () => {}
    readAsDataURL(blob: { data: string }) {
      this.result = 'data:image/jpeg;base64,' + blob.data
      this.onload()
    }
  } as unknown as typeof FileReader
  encode.mockResolvedValue({ uri: 'file:///temp.jpg', width: 500, height: 750 })
  post.mockResolvedValue({ data: { success: true, data: { url: ref } } })
})
afterEach(() => {
  jest.restoreAllMocks()
  global.FileReader = reader
})
it('重新編碼、長邊縮小後以登入帳號上傳並清理兩份暫存檔', async () => {
  const append = jest.spyOn(FormData.prototype, 'append')
  mockSizes.set('file:///large.jpg', 512001)
  encode.mockResolvedValueOnce({ uri: 'file:///large.jpg', width: 1800, height: 3200 })
  const { result } = renderHook(() => useAscentPhotoUpload())
  await act(async () => {
    expect(await result.current.upload('file:///original.jpg')).toBe(ref)
  })
  expect(encode).toHaveBeenNthCalledWith(
    2,
    'file:///original.jpg',
    [{ resize: { height: 1600 } }],
    expect.objectContaining({ format: 'jpeg' })
  )
  expect(post).toHaveBeenCalledWith('/ascents/photos', expect.any(FormData), {
    params: { expected_user_id: 'alice' },
    headers: { 'Content-Type': 'multipart/form-data' },
  })
  expect(append).toHaveBeenCalledWith(
    'image',
    expect.objectContaining({ uri: 'file:///temp.jpg', type: 'image/jpeg', name: 'ascent.jpg' })
  )
  expect(mockRemove.mock.calls).toEqual([['file:///large.jpg'], ['file:///temp.jpg']])
  expect(result.current.uploading).toBe(false)
})
it.each([
  '編碼失敗',
  '檔案超限',
  '上傳失敗',
  '錯誤的網址',
  '壓縮中換帳號',
  '回應前換帳號',
])('%s 不退回公開相簿或送出原圖', async (mode) => {
  if (mode === '編碼失敗') encode.mockRejectedValueOnce(new Error())
  if (mode === '檔案超限') mockSizes.set('file:///temp.jpg', 512001)
  if (mode === '上傳失敗') post.mockRejectedValueOnce(new Error())
  if (mode === '錯誤的網址')
    post.mockResolvedValueOnce({
      data: { success: true, data: { url: 'https://example.org/public' } },
    })
  if (mode === '壓縮中換帳號')
    encode.mockImplementationOnce(async () => {
      mockAuth.user.id = 'bob'
      return { uri: 'file:///temp.jpg' }
    })
  if (mode === '回應前換帳號')
    post.mockImplementationOnce(async () => {
      mockAuth.user.id = 'bob'
      return { data: { success: true, data: { url: ref } } }
    })
  const { result } = renderHook(() => useAscentPhotoUpload())
  await act(async () => {
    await expect(result.current.upload('file:///original.jpg')).rejects.toThrow()
  })
  expect(post).toHaveBeenCalledTimes(
    ['上傳失敗', '錯誤的網址', '回應前換帳號'].includes(mode) ? 1 : 0
  )
  if (mode !== '編碼失敗') expect(mockRemove).toHaveBeenCalledWith('file:///temp.jpg')
  expect(mockRemove).not.toHaveBeenCalledWith('file:///original.jpg')
})
it('既有公開連結只交給 Image，不以帶登入憑證的 API 讀取', async () => {
  const url = 'https://example.org' + ref
  const view = render(<AscentPhoto uri={url} />)
  expect(view.getByTestId('picture').props.source).toEqual({ uri: url })
  for (const bad of [url, ref + '?a', ref + '/..', '//example.org']) {
    await expect(readAscentPhoto(bad, 'alice', new AbortController().signal)).rejects.toThrow()
  }
  expect(get).not.toHaveBeenCalled()
})
it('原圖僅存記憶體，換帳號立即隱藏，載入驗證期間不再要求圖片', async () => {
  const close = jest.fn()
  get
    .mockResolvedValueOnce({ data: { size: 4, type: 'image/jpeg', data: 'AAAA', close } })
    .mockRejectedValueOnce(new Error('denied'))
  const view = render(<AscentPhoto uri={ref} />)
  const img = await view.findByTestId('picture')
  expect(img.props).toMatchObject({
    cachePolicy: 'none',
    source: { uri: 'data:image/jpeg;base64,AAAA' },
  })
  expect(close).toHaveBeenCalled()
  expect(get).toHaveBeenCalledWith(
    ref,
    expect.objectContaining({
      params: { expected_user_id: 'alice' },
      responseType: 'blob',
      headers: { 'Cache-Control': 'no-store' },
    })
  )
  mockAuth.isLoading = true
  view.rerender(<AscentPhoto uri={ref} />)
  expect(view.queryByTestId('picture')).toBeNull()
  expect(get).toHaveBeenCalledTimes(1)
  mockAuth.isLoading = false
  mockAuth.user.id = 'bob'
  await act(async () => {
    view.rerender(<AscentPhoto uri={ref} />)
  })
  expect(get).toHaveBeenLastCalledWith(
    ref,
    expect.objectContaining({ params: { expected_user_id: 'bob' } })
  )
  expect(view.queryByTestId('picture')).toBeNull()
})
it('訪客可讀公開照片，換帳號後不得顯示舊請求回傳的影像', async () => {
  let finish!: () => void
  mockAuth.status = 'signOut'
  get
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ data: { size: 4, type: 'image/jpeg', data: 'AAAA' } })
      })
    )
    .mockRejectedValueOnce(new Error('denied'))
  const view = render(<AscentPhoto uri={ref} />)
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(ref, expect.objectContaining({ params: undefined }))
  )
  mockAuth.status = 'signIn'
  view.rerender(<AscentPhoto uri={ref} />)
  expect(get.mock.calls[0][1].signal.aborted).toBe(true)
  await act(async () => {
    finish()
  })
  expect(view.queryByTestId('picture')).toBeNull()
})

it('路線照片保留靜態圖片，從攀爬紀錄分頁讀出相對路徑', async () => {
  const client = new QueryClient()
  get.mockRejectedValueOnce(new Error('stories unavailable')).mockResolvedValueOnce({
    data: { success: true, data: [{ id: 'ascent', photos: [ref] }] },
  })
  const { result, unmount } = renderHook(() => useRoutePhotos('route', ['static']), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  await waitFor(() =>
    expect(result.current.data).toEqual([
      { source: 'static', url: 'static' },
      expect.objectContaining({ ascentId: 'ascent', url: ref }),
    ])
  )
  unmount()
  client.clear()
})
