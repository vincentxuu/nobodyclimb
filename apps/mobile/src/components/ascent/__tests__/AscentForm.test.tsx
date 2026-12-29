import { act, fireEvent, render } from '@testing-library/react-native'
import { AscentForm } from '../AscentForm'

const mockAscent = {
  id: 'asc-1',
  ascent_type: 'redpoint' as const,
  route_name: '浪人劍客',
  crag_name: '龍洞',
  grade: '5.12a',
  date: '2026-03-01',
  attempts: 3,
  rating: 4,
  notes: '備註',
}

describe('AscentForm', () => {
  it('renders when visible is true', () => {
    const { getByText } = render(
      <AscentForm
        visible={true}
        ascent={mockAscent}
        onSubmit={jest.fn()}
        onClose={jest.fn()}
        loading={false}
      />
    )
    expect(getByText('編輯攀登記錄')).toBeTruthy()
  })

  it('does not render content when visible is false', () => {
    const { queryByText } = render(
      <AscentForm
        visible={false}
        ascent={mockAscent}
        onSubmit={jest.fn()}
        onClose={jest.fn()}
        loading={false}
      />
    )
    expect(queryByText('編輯攀登記錄')).toBeNull()
  })

  it('pre-fills notes field with existing value', () => {
    const { getByDisplayValue } = render(
      <AscentForm
        visible={true}
        ascent={mockAscent}
        onSubmit={jest.fn()}
        onClose={jest.fn()}
        loading={false}
      />
    )
    expect(getByDisplayValue('備註')).toBeTruthy()
  })

  it('calls onClose when cancel pressed', () => {
    const onClose = jest.fn()
    const { getByText } = render(
      <AscentForm
        visible={true}
        ascent={mockAscent}
        onSubmit={onClose}
        onClose={onClose}
        loading={false}
      />
    )
    fireEvent.press(getByText('取消'))
    expect(onClose).toHaveBeenCalled()
  })

  it('calls onSubmit with updated data when save pressed', () => {
    const onSubmit = jest.fn()
    const { getByText, getByDisplayValue } = render(
      <AscentForm
        visible={true}
        ascent={mockAscent}
        onSubmit={onSubmit}
        onClose={jest.fn()}
        loading={false}
      />
    )
    fireEvent.changeText(getByDisplayValue('備註'), '新備註')
    fireEvent.press(getByText('儲存'))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ notes: '新備註' }))
  })

  it('disables save button when loading', () => {
    const { getByText } = render(
      <AscentForm
        visible={true}
        ascent={mockAscent}
        onSubmit={jest.fn()}
        onClose={jest.fn()}
        loading={true}
      />
    )
    expect(getByText('儲存')).toBeTruthy()
  })
})

it.each([true, false])('編輯時只送變更的媒體，移除最後一張 %s', (remove) => {
  const onSubmit = jest.fn()
  const view = render(
    <AscentForm
      visible
      ascent={{
        ...mockAscent,
        photos: ['https://example.org/a.jpg'],
        instagram_url: 'https://example.org/i',
      }}
      onSubmit={onSubmit}
      onClose={jest.fn()}
      loading={false}
    />
  )
  if (remove) fireEvent.press(view.getByLabelText('移除第 1 張照片'))
  fireEvent.changeText(view.getByDisplayValue('備註'), '新備註')
  fireEvent.press(view.getByText('儲存'))
  const sent = JSON.parse(JSON.stringify(onSubmit.mock.calls[0][0]))
  if (remove) expect(sent.photos).toEqual([])
  else expect(sent).not.toHaveProperty('photos')
  expect(sent).not.toHaveProperty('instagram_url')
  expect(sent).not.toHaveProperty('youtube_url')
})

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  ...jest.requireActual('@/__mocks__/react-native-reanimated'),
  FadeIn: { duration: () => ({ delay: () => undefined }) },
  FadeOut: { duration: () => undefined },
  Layout: { springify: () => undefined },
}))

jest.mock('expo-image-picker', () => ({
  MediaTypeOptions: { Images: 'images' },
  launchImageLibraryAsync: async () => ({
    canceled: false,
    assets: [{ uri: 'file:///photo.jpg' }],
  }),
}))
const mockUpload = jest.fn()
jest.mock('@/lib/hooks/useAscentPhoto', () => ({
  useAscentPhotoUpload: () => ({ upload: mockUpload, uploading: false }),
}))
it('上傳中移除舊照片，完成後只送新照片及清空的影片連結', async () => {
  let finish!: () => void
  const gate = new Promise<void>((resolve) => {
    finish = resolve
  })
  mockUpload.mockImplementationOnce(async () => {
    await gate
    return 'https://example.org/new'
  })
  const onSubmit = jest.fn()
  const view = render(
    <AscentForm
      visible
      ascent={{
        ...mockAscent,
        photos: ['https://example.org/old'],
        instagram_url: 'https://example.org/i',
      }}
      onSubmit={onSubmit}
      onClose={jest.fn()}
      loading={false}
    />
  )
  fireEvent.changeText(view.getByDisplayValue('https://example.org/i'), '')
  await act(async () => {
    fireEvent.press(view.getByText('從圖庫選擇'))
  })
  expect(mockUpload).toHaveBeenCalledTimes(1)
  fireEvent.press(view.getByLabelText('移除第 1 張照片'))
  await act(async () => {
    finish()
    await gate
  })
  fireEvent.press(view.getByText('儲存'))
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({ photos: ['https://example.org/new'], instagram_url: null })
  )
})
