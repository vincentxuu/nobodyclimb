import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { AscentForm } from '../AscentForm'
import { CreateAscentDialog } from '../CreateAscentDialog'

jest.mock('@/lib/api/services', () => ({ ascentPhotoService: { uploadImage: jest.fn() } }))
jest.mock('browser-image-compression', () =>
  jest.fn(async (file: File) => new File([file], file.name, { type: file.type }))
)
jest.mock('@/store/authStore', () => {
  const state = { status: 'signIn', user: { id: 'alice' }, isLoading: false }
  return {
    useAuthStore: Object.assign((select: (s: typeof state) => unknown) => select(state), {
      getState: () => state,
    }),
  }
})
jest.mock('../AscentTypeSelect', () => ({ AscentTypeSelect: () => null }))
jest.mock('@/components/ui/dialog', () => {
  const wrapper = ({ children }: { children: ReactNode }) => <div>{children}</div>
  return { Dialog: wrapper, DialogContent: wrapper, DialogHeader: wrapper, DialogTitle: wrapper }
})

async function submit(initial?: boolean, choice?: string) {
  const onSubmit = jest.fn()
  render(
    <AscentForm
      open
      routeId="route"
      routeName="route"
      onOpenChange={jest.fn()}
      onSubmit={onSubmit}
      initialData={initial === undefined ? undefined : { is_public: initial }}
    />
  )
  const visibility = screen.getByLabelText('這筆紀錄的可見範圍')
  expect(visibility).toHaveValue(initial === undefined ? 'default' : initial ? 'public' : 'private')
  if (choice) fireEvent.change(visibility, { target: { value: choice } })
  fireEvent.submit(visibility.closest('form')!)
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
  return onSubmit.mock.calls[0][0]
}
it('新增時保留帳號預設值，不寫死公開', async () => {
  const data = await submit()
  expect(data).not.toHaveProperty('is_public')
  expect(data).not.toHaveProperty('visibility_confirmed')
})
it.each([true, false])('編輯時保留原本的可見範圍 %s', async (initial) => {
  const data = await submit(initial)
  expect(data).not.toHaveProperty('is_public')
  expect(data).not.toHaveProperty('visibility_confirmed')
})
it('可逐筆改為私密', async () => {
  expect(await submit(undefined, 'private')).toMatchObject({ is_public: false })
})
it.each([undefined, false])('明確選擇公開時才送確認欄位，原值為 %s', async (initial) => {
  expect(await submit(initial, 'public')).toMatchObject({
    is_public: true,
    visibility_confirmed: true,
  })
})
jest.mock('@/hooks/api/useCrags', () => ({
  useCrags: () => ({}),
  useCragFullAreas: () => ({}),
  useCragFullRoutes: () => ({}),
  useAllCragsRoutes: () => ({
    data: [
      {
        cragId: 'site',
        cragName: 'test',
        route: { id: 'test-route', name: 'Summit', nameEn: 'Summit', grade: '5.10a' },
      },
    ],
  }),
}))
jest.mock('@/components/ui/scroll-area', () => ({
  ScrollArea: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))
it.each(['default', 'private', 'public'])('從個人紀錄新增時，可選擇 %s', async (choice) => {
  const onSubmit = jest.fn()
  render(<CreateAscentDialog open onOpenChange={jest.fn()} onSubmit={onSubmit} />)
  fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Summit' } })
  fireEvent.click(screen.getByRole('button', { name: /Summit/ }))
  const visibility = screen.getByLabelText('這筆紀錄的可見範圍')
  expect(visibility).toHaveValue('default')
  if (choice !== 'default') fireEvent.change(visibility, { target: { value: choice } })
  fireEvent.submit(visibility.closest('form')!)
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
  const payload = onSubmit.mock.calls[0][0]
  if (choice === 'default') expect(payload).not.toHaveProperty('is_public')
  else expect(payload.is_public).toBe(choice === 'public')
  expect(payload.visibility_confirmed).toBe(choice === 'public' ? true : undefined)
})

it.each([
  ['個人紀錄', false],
  ['路線頁', false],
  ['個人紀錄', true],
  ['路線頁', true],
] as const)('%s 新增失敗保留筆記與可見範圍，手動重試才再次送出（結果未明 %s）', async (entry, uncertain) => {
  const error = uncertain ? { isAxiosError: true, code: 'ERR_NETWORK' } : new Error('Not Found')
  const onSubmit = jest.fn().mockRejectedValueOnce(error).mockResolvedValueOnce({})
  const onOpenChange = jest.fn()
  const props = { open: true, onSubmit, onOpenChange }
  if (entry === '個人紀錄') {
    render(<CreateAscentDialog {...props} />)
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Summit' } })
    fireEvent.click(screen.getByRole('button', { name: /Summit/ }))
  } else {
    render(<AscentForm {...props} routeId="test-route" routeName="Summit" />)
  }
  const note = screen.getByLabelText(/筆記|notes/i)
  const visibility = screen.getByLabelText('這筆紀錄的可見範圍')
  fireEvent.change(note, { target: { value: '保留這筆心得' } })
  fireEvent.change(visibility, { target: { value: 'private' } })
  await act(async () => {
    fireEvent.submit(visibility.closest('form')!)
  })
  expect(onSubmit).toHaveBeenCalledTimes(1)
  expect(onOpenChange).not.toHaveBeenCalled()
  if (uncertain) expect(screen.getByRole('alert')).toBeInTheDocument()
  else expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(note).toHaveValue('保留這筆心得')
  expect(visibility).toHaveValue('private')
  fireEvent.submit(visibility.closest('form')!)
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2))
  expect(onSubmit.mock.calls[1][0]).toEqual(onSubmit.mock.calls[0][0])
  expect(onSubmit.mock.calls[1][0]).toMatchObject({ is_public: false, notes: '保留這筆心得' })
})

it.each(['個人紀錄', '路線頁'])('%s 在儲存中連續送出，只新增一筆', async (entry) => {
  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  const onSubmit = jest.fn(() => pending)
  const onOpenChange = jest.fn()
  const props = { open: true, onSubmit, onOpenChange }
  if (entry === '個人紀錄') {
    render(<CreateAscentDialog {...props} />)
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Summit' } })
    fireEvent.click(screen.getByRole('button', { name: /Summit/ }))
  } else {
    render(<AscentForm {...props} routeId="test-route" routeName="Summit" />)
  }
  const form = screen.getByLabelText('這筆紀錄的可見範圍').closest('form')!
  await act(async () => {
    fireEvent.submit(form)
    fireEvent.submit(form)
  })
  expect(onOpenChange).not.toHaveBeenCalled()
  expect(onSubmit).toHaveBeenCalledTimes(1)
  await act(async () => {
    finish()
    await pending
  })
  expect(onSubmit).toHaveBeenCalledTimes(1)
  if (entry === '個人紀錄') {
    expect(screen.queryByLabelText('這筆紀錄的可見範圍')).not.toBeInTheDocument()
  } else {
    expect(onOpenChange).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  }
})

it.each([true, false])('編輯紀錄只送變更的媒體，移除最後一張 %s', async (remove) => {
  const onSubmit = jest.fn()
  const { container } = render(
    <AscentForm
      open
      routeId="route"
      routeName="route"
      onOpenChange={jest.fn()}
      onSubmit={onSubmit}
      initialData={{
        is_public: false,
        photos: ['https://example.org/a.jpg'],
        youtube_url: 'https://example.org/video',
      }}
    />
  )
  if (remove)
    fireEvent.click(screen.getByAltText('Uploaded').parentElement!.querySelector('button')!)
  fireEvent.submit(container.querySelector('form')!)
  await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
  const sent = JSON.parse(JSON.stringify(onSubmit.mock.calls[0][0]))
  if (remove) expect(sent.photos).toEqual([])
  else expect(sent).not.toHaveProperty('photos')
  expect(sent).not.toHaveProperty('youtube_url')
  expect(sent).not.toHaveProperty('instagram_url')
})

it('上傳中移除舊照片，完成後只送兩張新照片及清空的影片連結', async () => {
  const { ascentPhotoService } = await import('@/lib/api/services')
  const upload = ascentPhotoService.uploadImage as jest.Mock
  let finish!: () => void
  const gate = new Promise<void>((resolve) => {
    finish = resolve
  })
  upload.mockImplementationOnce(async () => {
    await gate
    return { data: { url: 'https://example.org/new1' } }
  })
  upload.mockResolvedValueOnce({ data: { url: 'https://example.org/new2' } })
  const create = URL.createObjectURL
  const revoke = URL.revokeObjectURL
  URL.createObjectURL = jest.fn(() => 'blob:test')
  URL.revokeObjectURL = jest.fn()
  jest.useFakeTimers()
  try {
    const onSubmit = jest.fn()
    const { container } = render(
      <AscentForm
        open
        routeId="route"
        routeName="route"
        onOpenChange={jest.fn()}
        onSubmit={onSubmit}
        initialData={{
          is_public: false,
          photos: ['https://example.org/old'],
          youtube_url: 'https://example.org/video',
        }}
      />
    )
    fireEvent.change(screen.getByDisplayValue('https://example.org/video'), {
      target: { value: '' },
    })
    const files = ['one', 'two'].map(
      (name) => new File([name], name + '.jpg', { type: 'image/jpeg' })
    )
    await act(async () => {
      fireEvent.change(container.querySelector('input[type=file]')!, { target: { files } })
    })
    expect(upload).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByAltText('Uploaded').parentElement!.querySelector('button')!)
    await act(async () => {
      finish()
      await gate
    })
    expect(upload).toHaveBeenCalledTimes(2)
    await act(async () => {
      fireEvent.submit(container.querySelector('form')!)
    })
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        photos: ['https://example.org/new1', 'https://example.org/new2'],
        youtube_url: null,
      })
    )
  } finally {
    act(() => {
      jest.runOnlyPendingTimers()
    })
    jest.useRealTimers()
    URL.createObjectURL = create
    URL.revokeObjectURL = revoke
  }
})

it.each(['個人紀錄', '路線頁'])('%s 等待儲存時不能取消表單而遺失結果提醒', async (entry) => {
  const props = { open: true, onSubmit: jest.fn(), onOpenChange: jest.fn(), isLoading: true }
  if (entry === '個人紀錄') {
    render(<CreateAscentDialog {...props} />)
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'Summit' } })
    fireEvent.click(screen.getByRole('button', { name: /Summit/ }))
    expect(screen.getByRole('button', { name: '返回' })).toBeDisabled()
  } else {
    render(<AscentForm {...props} routeId="test-route" routeName="Summit" />)
  }
  const cancel = screen.getByRole('button', { name: /cancel|取消/i })
  expect(cancel).toBeDisabled()
  fireEvent.click(cancel)
  expect(props.onOpenChange).not.toHaveBeenCalled()
})
