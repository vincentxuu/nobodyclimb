import { WB_COLORS } from '@nobodyclimb/constants'
import type { GoalDraftCard as Draft } from '@nobodyclimb/schemas'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { useColorScheme } from 'react-native'
import { GoalDraftCard } from '../GoalDraftCard'

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({
  __esModule: true,
  default: jest.fn(() => 'light'),
}))

const mockPost = jest.fn()
jest.mock('@/lib/api', () => ({
  apiClient: { post: (...args: unknown[]) => mockPost(...args) },
}))

function draft(): Draft {
  return {
    id: 'draft-1',
    module: 'goals',
    operation_id: 'draft-1',
    expires_at: new Date(Date.now() + 60000).toISOString(),
    approval_token: 'approve',
    payload: { action: 'create', title: '挑戰', target: '5.11', goal_type: 'grade' },
  }
}
const ok = { data: { success: true, data: { goal_id: 'goal-1', undo_token: 'undo' } } }
afterEach(() => {
  mockPost.mockReset()
  jest.useRealTimers()
})

it('編輯後需確認才提交，可用復原票證撤回一次', async () => {
  mockPost.mockResolvedValue(ok)
  render(<GoalDraftCard draft={draft()} />)
  fireEvent.changeText(screen.getByLabelText('目標名稱'), ' 挑戰新難度 ')
  fireEvent.changeText(screen.getByLabelText('目標日期'), '2027-02-29')
  fireEvent.press(screen.getByText('確認建立'))
  expect(screen.getByText(/有效日期/)).toBeTruthy()
  expect(mockPost).not.toHaveBeenCalled()
  fireEvent.changeText(screen.getByLabelText('目標日期'), '2028-02-29')
  fireEvent.press(screen.getByText('確認建立'))
  expect(await screen.findByText('已建立目標')).toBeTruthy()
  expect(mockPost).toHaveBeenCalledWith('/goals/drafts/draft-1/confirm', {
    approval_token: 'approve',
    payload: { ...draft().payload, title: '挑戰新難度', target_date: '2028-02-29' },
  })
  fireEvent.press(screen.getByText('復原'))
  expect(await screen.findByText('已復原這次變更')).toBeTruthy()
  expect(mockPost).toHaveBeenLastCalledWith('/goals/drafts/draft-1/undo', { undo_token: 'undo' })
  expect(mockPost).toHaveBeenCalledTimes(2)
  expect(screen.queryByText('復原')).toBeNull()
})

it('放棄不會送出確認', async () => {
  mockPost.mockResolvedValue(ok)
  render(<GoalDraftCard draft={draft()} />)
  fireEvent.press(screen.getByText('放棄'))
  expect(await screen.findByText('已放棄這張草稿')).toBeTruthy()
  expect(mockPost).toHaveBeenCalledWith('/goals/drafts/draft-1/discard', {
    approval_token: 'approve',
  })
  expect(mockPost).toHaveBeenCalledTimes(1)
})

it('記錄失敗保留編輯內容供重試', async () => {
  mockPost.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(ok)
  render(
    <GoalDraftCard
      draft={{
        ...draft(),
        goal_title: '進階',
        payload: { action: 'progress', goal_id: 'goal-1', current_value: '1' },
      }}
    />
  )
  fireEvent.changeText(screen.getByLabelText('目前進度'), '3')
  fireEvent.press(screen.getByText('確認記錄'))
  expect(await screen.findByText(/網路連線失敗/)).toBeTruthy()
  fireEvent.press(screen.getByText('確認記錄'))
  expect(await screen.findByText('已記錄進度')).toBeTruthy()
  expect(mockPost).toHaveBeenLastCalledWith('/goals/drafts/draft-1/confirm', {
    approval_token: 'approve',
    payload: { action: 'progress', goal_id: 'goal-1', current_value: '3' },
  })
})

it('到期後停用確認並停止計時', () => {
  jest.useFakeTimers()
  render(<GoalDraftCard draft={draft()} />)
  act(() => {
    jest.advanceTimersByTime(60100)
  })
  expect(screen.queryByText('確認建立')).toBeNull()
  expect(screen.getByText(/草稿已過期/)).toBeTruthy()
  expect(jest.getTimerCount()).toBe(0)
})

it.each(['放棄', '確認建立'])('伺服器回覆 %s 已過期時停用操作', async (label) => {
  mockPost.mockRejectedValue({ response: { status: 410, data: { error: 'draft_expired' } } })
  render(<GoalDraftCard draft={draft()} />)
  fireEvent.press(screen.getByText(label))
  expect(await screen.findByText(/草稿已過期/)).toBeTruthy()
  expect(screen.queryByText('確認建立')).toBeNull()
  expect(screen.queryByText('放棄')).toBeNull()
})

it.each(['dark', 'light'] as const)('依 %s 模式顯示可辨識的輸入欄位', (scheme) => {
  jest.mocked(useColorScheme).mockReturnValue(scheme)
  render(<GoalDraftCard draft={draft()} />)
  expect(screen.getByLabelText('目標名稱')).toHaveStyle({
    color: scheme === 'dark' ? WB_COLORS[0] : WB_COLORS[100],
    backgroundColor: scheme === 'dark' ? WB_COLORS[100] : WB_COLORS[0],
  })
})
it('重新打開已確認的草稿時保留編輯後的目標與復原操作', async () => {
  const card = draft()
  const update = jest.fn()
  mockPost.mockResolvedValue(ok)
  const { unmount } = render(<GoalDraftCard draft={card} onStateChange={update} />)
  fireEvent.changeText(screen.getByLabelText('目標名稱'), '挑戰新路線')
  await act(async () => {
    fireEvent.press(screen.getByText('確認建立'))
  })
  expect(update).toHaveBeenLastCalledWith(
    card.id,
    expect.objectContaining({
      status: 'confirmed',
      confirmedTitle: '挑戰新路線',
      undoToken: 'undo',
    })
  )
  unmount()
  render(<GoalDraftCard draft={card} state={update.mock.lastCall?.[1]} onStateChange={update} />)
  expect(screen.queryByText('確認建立')).toBeNull()
  expect(screen.getByText(/挑戰新路線/)).toBeTruthy()
  await act(async () => {
    fireEvent.press(screen.getByText('復原'))
  })
  expect(update).toHaveBeenLastCalledWith(card.id, expect.objectContaining({ status: 'undone' }))
})

it('關閉再打開時保留尚未送出的編輯欄位', () => {
  const card = draft()
  const update = jest.fn()
  const { unmount } = render(<GoalDraftCard draft={card} onStateChange={update} />)
  fireEvent.changeText(screen.getByLabelText('目標名稱'), '還沒送出的標題')
  fireEvent.press(screen.getByLabelText('路線'))
  unmount()
  render(<GoalDraftCard draft={card} state={update.mock.lastCall?.[1]} onStateChange={update} />)
  expect(screen.getByLabelText('目標名稱').props.value).toBe('還沒送出的標題')
  expect(screen.getByLabelText('路線').props.accessibilityState).toEqual(
    expect.objectContaining({ selected: true })
  )
})

it.each([
  [409, /已在其他地方處理/],
  [404, /已不存在/],
])('確認回 %s 時轉為唯讀，不顯示後端訊息', async (status, message) => {
  mockPost.mockRejectedValue({
    response: { status, data: { success: false, error: 'Conflict', message: '後端原始訊息' } },
  })
  render(<GoalDraftCard draft={draft()} />)
  fireEvent.press(screen.getByText('確認建立'))
  expect(await screen.findByText(message)).toBeTruthy()
  expect(screen.queryByText('後端原始訊息')).toBeNull()
  expect(screen.queryByText('確認建立')).toBeNull()
  expect(screen.queryByText('放棄')).toBeNull()
})

it.each([
  [409, /無法復原/],
  [410, /復原期限已過/],
])('復原回 %s 時清掉票證並停止顯示復原按鈕', async (status, message) => {
  mockPost.mockResolvedValueOnce(ok).mockRejectedValueOnce({
    response: { status, data: { success: false, message: '後端原始訊息' } },
  })
  render(<GoalDraftCard draft={draft()} />)
  fireEvent.press(screen.getByText('確認建立'))
  expect(await screen.findByText('已建立目標')).toBeTruthy()
  fireEvent.press(screen.getByText('復原'))
  expect(await screen.findByText(message)).toBeTruthy()
  expect(screen.queryByText('復原')).toBeNull()
  expect(screen.queryByText('後端原始訊息')).toBeNull()
  expect(mockPost).toHaveBeenCalledTimes(2)
})

it('操作按鈕與目標類型的觸控範圍至少 44pt', () => {
  render(<GoalDraftCard draft={draft()} />)
  const chip = screen.getByLabelText('難度')
  const chipStyle = Object.assign({}, ...[chip.props.style].flat(Infinity).filter(Boolean))
  const slop = chip.props.hitSlop ?? {}
  expect(chipStyle.minHeight + (slop.top ?? 0) + (slop.bottom ?? 0)).toBeGreaterThanOrEqual(44)
})

it('到期時間無法解析時視為已過期', () => {
  render(<GoalDraftCard draft={{ ...draft(), expires_at: 'not-a-date' }} />)
  expect(screen.queryByText('確認建立')).toBeNull()
  expect(screen.getByText(/草稿已過期/)).toBeTruthy()
})
