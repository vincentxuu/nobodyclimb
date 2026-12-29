import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import imageCompression from 'browser-image-compression'
import apiClient from '@/lib/api/client'
import { ascentPhotoService } from '@/lib/api/services'
import { AscentPhoto } from '../AscentPhoto'
import { AscentPhotoUpload } from '../AscentPhotoUpload'

let mockOwner: string | null = 'alice'
let mockLoading = false
function mockAuth() {
  return {
    status: mockOwner ? 'signIn' : 'signOut',
    isLoading: mockLoading,
    user: mockOwner ? { id: mockOwner } : null,
  }
}
jest.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign((select: (s: unknown) => unknown) => select(mockAuth()), {
    getState: () => mockAuth(),
  }),
}))
jest.mock('@/lib/api/client', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}))
jest.mock('browser-image-compression', () => jest.fn())
const get = jest.mocked(apiClient.get)
const post = jest.mocked(apiClient.post)
const ref = '/ascents/photos/' + 'a'.repeat(32)
const picture = new Blob(['private'], { type: 'image/jpeg' })
const create = URL.createObjectURL
const revoke = URL.revokeObjectURL
const image = () => <AscentPhoto src={ref} alt="photo" className="test" />
beforeEach(() => {
  jest.resetAllMocks()
  mockOwner = 'alice'
  mockLoading = false
  URL.createObjectURL = jest.fn(() => 'blob:private')
  URL.revokeObjectURL = jest.fn()
})
afterEach(() => {
  URL.createObjectURL = create
  URL.revokeObjectURL = revoke
})
it('照片只給當前帳號，驗證中清空並回收，訪客改向公開 API 重新讀取', async () => {
  get.mockResolvedValue({ data: picture })
  const view = render(image())
  expect(await screen.findByAltText('photo')).toHaveAttribute('src', 'blob:private')
  expect(get).toHaveBeenCalledWith(ref, {
    params: { expected_user_id: 'alice' },
    responseType: 'blob',
    signal: expect.any(AbortSignal),
  })
  mockLoading = true
  view.rerender(image())
  expect(screen.queryByAltText('photo')).toBeNull()
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:private')
  expect(get).toHaveBeenCalledTimes(1)
  mockOwner = null
  mockLoading = false
  get.mockRejectedValueOnce(new Error('private'))
  view.rerender(image())
  await screen.findByRole('img', { name: 'photo' })
  expect(screen.queryByAltText('photo')).toBeNull()
  expect(get).toHaveBeenLastCalledWith(ref, expect.objectContaining({ params: undefined }))
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
})
it('切換帳號後丟棄舊回應，卸載時回收新圖', async () => {
  let release!: (value: unknown) => void
  get.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve
    })
  )
  const view = render(image())
  const signal = get.mock.calls[0][1]?.signal
  mockOwner = 'bob'
  get.mockResolvedValueOnce({ data: picture })
  view.rerender(image())
  expect(signal?.aborted).toBe(true)
  expect(await screen.findByAltText('photo')).toHaveAttribute('src', 'blob:private')
  await act(async () => release({ data: picture }))
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
  view.unmount()
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:private')
})
it('舊照片仍可讀，不會帶登入資訊請求外站或非預期 API', async () => {
  const legacy = 'https://example.org/one.jpg'
  render(<AscentPhoto src={legacy} alt="legacy" className="test" />)
  expect(screen.getByAltText('legacy')).toHaveAttribute('src', legacy)
  for (const invalid of [legacy, ref + '?user=bob', '/users/me']) {
    await expect(
      ascentPhotoService.read(invalid, 'alice', new AbortController().signal)
    ).rejects.toThrow('invalid_ascent_photo')
  }
  expect(get).not.toHaveBeenCalled()
})
it('小檔也重新編碼，僅上傳處理結果，回傳前換帳號不回填', async () => {
  const raw = new File(['input'], 'gps.jpg', { type: 'image/jpeg' })
  const normalized = new File(['clean'], 'fixed.jpg', { type: 'image/jpeg' })
  jest.mocked(imageCompression).mockResolvedValueOnce(normalized)
  const onChange = jest.fn()
  let release!: (value: unknown) => void
  post.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve
    })
  )
  const view = render(<AscentPhotoUpload photos={[]} onChange={onChange} />)
  fireEvent.change(view.container.querySelector('input')!, { target: { files: [raw] } })
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  expect(post).toHaveBeenCalledWith(
    '/ascents/photos',
    expect.any(FormData),
    expect.objectContaining({ params: { expected_user_id: 'alice' } })
  )
  expect((post.mock.calls[0][1] as FormData).get('image')).toHaveProperty('size', normalized.size)
  mockOwner = 'bob'
  await act(async () => release({ data: { success: true, data: { url: ref } } }))
  expect(onChange).not.toHaveBeenCalled()
  view.unmount()
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:private')
})
it('編碼失敗不傳原始檔，也不回退公開相簿', async () => {
  const raw = new File(['input'], 'gps.jpg', { type: 'image/jpeg' })
  jest.mocked(imageCompression).mockRejectedValueOnce(new Error('compression failed'))
  const onChange = jest.fn()
  const view = render(<AscentPhotoUpload photos={[]} onChange={onChange} />)
  await act(async () => {
    fireEvent.change(view.container.querySelector('input')!, { target: { files: [raw] } })
  })
  expect(imageCompression).toHaveBeenCalledTimes(1)
  expect(post).not.toHaveBeenCalled()
  expect(onChange).not.toHaveBeenCalled()
  view.unmount()
})

it('上傳成功只回填受控路徑，預覽另以同一帳號讀取並回收兩個網址', async () => {
  const raw = new File(['input'], 'gps.jpg', { type: 'image/jpeg' })
  const normalized = new File(['clean'], 'clean.jpg', { type: 'image/jpeg' })
  jest.mocked(imageCompression).mockResolvedValueOnce(normalized)
  jest
    .mocked(URL.createObjectURL)
    .mockReturnValueOnce('blob:local')
    .mockReturnValueOnce('blob:server')
  post.mockResolvedValueOnce({ data: { success: true, data: { url: ref } } })
  get.mockResolvedValueOnce({ data: picture })
  const onChange = jest.fn()
  const view = render(<AscentPhotoUpload photos={[]} onChange={onChange} />)
  fireEvent.change(view.container.querySelector('input')!, { target: { files: [raw] } })
  await waitFor(() => expect(onChange).toHaveBeenCalledWith([ref]))
  view.rerender(<AscentPhotoUpload photos={[ref]} onChange={onChange} />)
  expect(await screen.findByAltText('Uploaded')).toHaveAttribute('src', 'blob:server')
  expect(get).toHaveBeenCalledWith(
    ref,
    expect.objectContaining({ params: { expected_user_id: 'alice' } })
  )
  view.unmount()
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:local')
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:server')
})

it('拒絕上傳回傳的相簿公開網址', async () => {
  const file = new File(['clean'], 'clean.jpg', { type: 'image/jpeg' })
  post.mockResolvedValueOnce({
    data: { success: true, data: { url: 'https://example.org/gallery/invalid.jpg' } },
  })
  await expect(ascentPhotoService.uploadImage(file, 'alice')).rejects.toThrow(
    'invalid_ascent_photo'
  )
})
