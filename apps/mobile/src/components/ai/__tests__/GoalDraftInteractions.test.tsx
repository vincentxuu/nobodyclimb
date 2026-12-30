import { WB_COLORS } from '@nobodyclimb/constants'
import type { GoalDraftCard as Draft } from '@nobodyclimb/schemas'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { useColorScheme } from 'react-native'
import { GoalDraftCard } from '../GoalDraftCard'

jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({
  __esModule: true,
  default: jest.fn(() => 'light'),
}))

jest.mock('@/store/authStore', () => ({
  useAuthStore: { getState: () => ({ user: { id: 'alice' } }) },
}))
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ cancelQueries: jest.fn(), invalidateQueries: jest.fn() }),
}))
const mockGet = jest.fn()
const mockPost = jest.fn()
jest.mock('@/lib/api', () => ({
  apiClient: {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
  },
}))

const ownsSession = () => true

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
  mockGet.mockReset()
  mockPost.mockReset()
  jest.useRealTimers()
})

it.each([
  'pending',
  'confirming',
  'discarding',
] as const)('在 %s 狀態保留草稿提示、虛線框及新增依據', (status) => {
  render(<GoalDraftCard ownsSession={ownsSession} draft={draft()} state={{ status }} />)
  expect(screen.root).toHaveStyle({ borderStyle: 'dashed' })
  expect(screen.getByText('✦ 草稿 · 確認後才生效')).toBeTruthy()
  expect(screen.getByText('依據你在對話中提出的目標')).toBeTruthy()
})

function expectClosedCard() {
  expect(screen.root).toHaveStyle({ borderStyle: 'solid' })
  expect(screen.queryByText(/確認後才生效/)).toBeNull()
  expect(screen.queryByText(/^依據/)).toBeNull()
}

it('編輯後需確認才提交，可用復原票證撤回一次', async () => {
  mockPost.mockResolvedValue(ok)
  render(<GoalDraftCard ownsSession={ownsSession} draft={draft()} />)
  fireEvent.changeText(screen.getByLabelText('目標名稱'), ' 挑戰新難度 ')
  fireEvent.changeText(screen.getByLabelText('目標日期'), '2027-02-29')
  fireEvent.press(screen.getByText('確認建立'))
  expect(screen.getByText(/有效日期/)).toBeTruthy()
  expect(mockPost).not.toHaveBeenCalled()
  fireEvent.changeText(screen.getByLabelText('目標日期'), '2028-02-29')
  fireEvent.press(screen.getByText('確認建立'))
  expect(await screen.findByText('已建立目標')).toBeTruthy()
  expectClosedCard()
  expect(mockPost).toHaveBeenCalledWith('/goals/drafts/draft-1/confirm', {
    approval_token: 'approve',
    payload: { ...draft().payload, title: '挑戰新難度', target_date: '2028-02-29' },
  })
  fireEvent.press(screen.getByText('復原'))
  expect(await screen.findByText('已復原這次變更')).toBeTruthy()
  expectClosedCard()
  expect(mockPost).toHaveBeenLastCalledWith('/goals/drafts/draft-1/undo', { undo_token: 'undo' })
  expect(mockPost).toHaveBeenCalledTimes(2)
  expect(screen.queryByText('復原')).toBeNull()
})

it('放棄不會送出確認', async () => {
  mockPost.mockResolvedValue(ok)
  render(<GoalDraftCard ownsSession={ownsSession} draft={draft()} />)
  fireEvent.press(screen.getByText('放棄'))
  expect(await screen.findByText('已放棄這張草稿')).toBeTruthy()
  expectClosedCard()
  expect(mockPost).toHaveBeenCalledWith('/goals/drafts/draft-1/discard', {
    approval_token: 'approve',
  })
  expect(mockPost).toHaveBeenCalledTimes(1)
})

it('記錄失敗保留編輯內容供重試', async () => {
  mockPost.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(ok)
  render(
    <GoalDraftCard
      ownsSession={ownsSession}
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
  render(<GoalDraftCard ownsSession={ownsSession} draft={draft()} />)
  act(() => {
    jest.advanceTimersByTime(60100)
  })
  expect(screen.queryByText('確認建立')).toBeNull()
  expect(screen.getByText(/草稿已過期/)).toBeTruthy()
  expectClosedCard()
  expect(jest.getTimerCount()).toBe(0)
})

it.each(['放棄', '確認建立'])('伺服器回覆 %s 已過期時停用操作', async (label) => {
  mockPost.mockRejectedValue({ response: { status: 410, data: { error: 'draft_expired' } } })
  render(<GoalDraftCard ownsSession={ownsSession} draft={draft()} />)
  fireEvent.press(screen.getByText(label))
  expect(await screen.findByText(/草稿已過期/)).toBeTruthy()
  expectClosedCard()
  expect(screen.queryByText('確認建立')).toBeNull()
  expect(screen.queryByText('放棄')).toBeNull()
})

it.each(['dark', 'light'] as const)('依 %s 模式顯示可辨識的輸入欄位', (scheme) => {
  jest.mocked(useColorScheme).mockReturnValue(scheme)
  render(<GoalDraftCard ownsSession={ownsSession} draft={draft()} />)
  expect(screen.getByLabelText('目標名稱')).toHaveStyle({
    color: scheme === 'dark' ? WB_COLORS[0] : WB_COLORS[100],
    backgroundColor: scheme === 'dark' ? WB_COLORS[100] : WB_COLORS[0],
  })
})
it('重新打開已確認的草稿時保留編輯後的目標與復原操作', async () => {
  const card = draft()
  const update = jest.fn()
  mockPost.mockResolvedValue(ok)
  const { unmount } = render(
    <GoalDraftCard ownsSession={ownsSession} draft={card} onStateChange={update} />
  )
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
  render(
    <GoalDraftCard
      ownsSession={ownsSession}
      draft={card}
      state={update.mock.lastCall?.[1]}
      onStateChange={update}
    />
  )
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
  const { unmount } = render(
    <GoalDraftCard ownsSession={ownsSession} draft={card} onStateChange={update} />
  )
  fireEvent.changeText(screen.getByLabelText('目標名稱'), '還沒送出的標題')
  fireEvent.press(screen.getByLabelText('路線'))
  unmount()
  render(
    <GoalDraftCard
      ownsSession={ownsSession}
      draft={card}
      state={update.mock.lastCall?.[1]}
      onStateChange={update}
    />
  )
  expect(screen.getByLabelText('目標名稱').props.value).toBe('還沒送出的標題')
  expect(screen.getByLabelText('路線').props.accessibilityState).toEqual(
    expect.objectContaining({ selected: true })
  )
})

it.each([
  [409, /已在其他地方處理/],
  [404, /這張卡片已失效。請到設定中的「我的目標與草稿」查看。/],
])('確認回 %s 時轉為唯讀，不顯示後端訊息', async (status, message) => {
  mockPost.mockRejectedValue({
    response: { status, data: { success: false, error: 'Conflict', message: '後端原始訊息' } },
  })
  render(<GoalDraftCard ownsSession={ownsSession} draft={draft()} />)
  fireEvent.press(screen.getByText('確認建立'))
  expect(await screen.findByText(message)).toBeTruthy()
  expect(screen.queryByText('後端原始訊息')).toBeNull()
  expect(screen.queryByText('確認建立')).toBeNull()
  expect(screen.queryByText('放棄')).toBeNull()
})

it.each([
  [404, /這張卡片的復原功能已失效/],
  [409, /無法復原/],
  [410, /復原期限已過/],
])('復原回 %s 時清掉票證並停止顯示復原按鈕', async (status, message) => {
  mockPost.mockResolvedValueOnce(ok).mockRejectedValueOnce({
    response: { status, data: { success: false, message: '後端原始訊息' } },
  })
  render(<GoalDraftCard ownsSession={ownsSession} draft={draft()} />)
  fireEvent.press(screen.getByText('確認建立'))
  expect(await screen.findByText('已建立目標')).toBeTruthy()
  fireEvent.press(screen.getByText('復原'))
  expect(await screen.findByText(message)).toBeTruthy()
  expect(screen.queryByText('復原')).toBeNull()
  expect(screen.queryByText('後端原始訊息')).toBeNull()
  expect(mockPost).toHaveBeenCalledTimes(2)
})

it('操作按鈕與目標類型的觸控範圍至少 44pt', () => {
  render(<GoalDraftCard ownsSession={ownsSession} draft={draft()} />)
  const chip = screen.getByLabelText('難度')
  const chipStyle = Object.assign({}, ...[chip.props.style].flat(Infinity).filter(Boolean))
  const slop = chip.props.hitSlop ?? {}
  expect(chipStyle.minHeight + (slop.top ?? 0) + (slop.bottom ?? 0)).toBeGreaterThanOrEqual(44)
})

it('到期時間無法解析時視為已過期', () => {
  render(
    <GoalDraftCard ownsSession={ownsSession} draft={{ ...draft(), expires_at: 'not-a-date' }} />
  )
  expect(screen.queryByText('確認建立')).toBeNull()
  expect(screen.getByText(/草稿已過期/)).toBeTruthy()
  expectClosedCard()
})

it.each([null, '5.10a'])('進度預覽保留原值 %s，僅確認時送出編輯結果', async (from) => {
  mockPost.mockResolvedValue(ok)
  const payload = { action: 'progress' as const, goal_id: 'goal-1', current_value: '5.10b' }
  render(
    <GoalDraftCard
      ownsSession={ownsSession}
      draft={{
        ...draft(),
        payload,
        preview: {
          kind: 'progress',
          target_id: payload.goal_id,
          base_version: 'a'.repeat(64),
          rows: [
            {
              key: 'current_value',
              from,
              to: payload.current_value,
              reason: 'progress',
              default: 'keep',
            },
          ],
          constraints_note: 'active_unchanged',
        },
      }}
    />
  )
  expect(screen.getByText('依據你的要求與原目標紀錄')).toBeTruthy()
  expect(screen.getByText('確認後：5.10b')).toBeTruthy()
  fireEvent.changeText(screen.getByLabelText('新進度'), ' ')
  expect(screen.getByText('確認後：待填寫')).toBeTruthy()
  fireEvent.press(screen.getByText('確認記錄'))
  fireEvent.changeText(screen.getByLabelText('新進度'), ' 5.10c ')
  expect(screen.getByText('目前進度：' + (from ?? '尚未設定'))).toBeTruthy()
  expect(screen.getByText('確認後：5.10c')).toBeTruthy()
  expect(mockPost).not.toHaveBeenCalled()
  fireEvent.press(screen.getByText('確認記錄'))
  expect(await screen.findByText('已記錄進度')).toBeTruthy()
  expect(mockPost).toHaveBeenCalledWith('/goals/drafts/draft-1/confirm', {
    approval_token: 'approve',
    payload: { ...payload, current_value: '5.10c' },
  })
})

it('完成預覽顯示前後狀態，版本衝突時移除過時預覽與操作', async () => {
  mockPost.mockRejectedValue({ response: { status: 409, data: { error: 'Conflict' } } })
  render(
    <GoalDraftCard
      ownsSession={ownsSession}
      draft={{
        ...draft(),
        payload: { action: 'achieve', goal_id: 'goal-1' },
        preview: {
          kind: 'achieve',
          target_id: 'goal-1',
          base_version: 'a'.repeat(64),
          rows: [
            { key: 'status', from: 'active', to: 'achieved', reason: 'achieve', default: 'keep' },
          ],
          constraints_note: 'active_unchanged',
        },
      }}
    />
  )
  expect(screen.getByText('依據你的要求與原目標紀錄')).toBeTruthy()
  expect(screen.getByText('目前狀態：進行中')).toBeTruthy()
  expect(screen.getByText('確認後：已達成')).toBeTruthy()
  expect(screen.getByText(/仍在進行中且未被修改/)).toBeTruthy()
  fireEvent.press(screen.getByText('確認完成'))
  expect(await screen.findByText(/目標已有變更/)).toBeTruthy()
  expectClosedCard()
  expect(screen.queryByText('確認後：已達成')).toBeNull()
  expect(screen.queryByText('確認完成')).toBeNull()
  expect(screen.queryByText('放棄')).toBeNull()
})

it('變更難度時提醒檢查原難度，還原或自行改字後移除提示', () => {
  const card = draft()
  card.payload = {
    action: 'create',
    goal_type: 'grade',
    title: '挑戰V3',
    target: 'V3',
    notes: '已經能爬v3',
  }
  render(<GoalDraftCard ownsSession={ownsSession} draft={card} />)
  const target = screen.getByLabelText('目標內容')
  fireEvent.changeText(target, 'V5')
  expect(screen.getByText(/目標名稱仍提到/)).toBeTruthy()
  expect(screen.getByText(/備註仍提到/)).toBeTruthy()
  fireEvent.changeText(target, ' V3 ')
  expect(screen.queryByText(/仍提到/)).toBeNull()
  fireEvent.changeText(target, 'V5')
  fireEvent.changeText(screen.getByLabelText('目標名稱'), '挑戰V5')
  expect(screen.queryByText(/目標名稱仍提到/)).toBeNull()
  expect(screen.getByText(/備註仍提到/)).toBeTruthy()
  fireEvent.changeText(screen.getByLabelText('備註'), '六月完攀')
  expect(screen.queryByText(/仍提到/)).toBeNull()
  expect(mockPost).not.toHaveBeenCalled()
})

it.each([
  ['放棄', 409, 'discarded', '已放棄這張草稿'],
  ['復原', 404, 'undone', '已復原這次變更'],
  ['復原', 503, 'undone', '已復原這次變更'],
] as const)('%s 回應遺失，重送收到 %s，僅靠本人結果結束操作', async (label, status, outcome, message) => {
  render(<GoalDraftCard ownsSession={ownsSession} draft={draft()} />)
  if (label === '復原') {
    mockPost.mockResolvedValueOnce(ok)
    fireEvent.press(screen.getByText('確認建立'))
    await screen.findByText('復原')
    mockPost.mockClear()
  }
  mockPost.mockRejectedValueOnce({ response: { status } })
  mockGet.mockResolvedValueOnce({
    data: { success: true, data: { id: 'draft-1', status: outcome } },
  })
  fireEvent.press(screen.getByText(label))
  expect(await screen.findByText(message)).toBeTruthy()
  expect(mockPost).toHaveBeenCalledTimes(1)
  expect(mockGet).toHaveBeenCalledWith('/goals/drafts/draft-1/outcome', {
    params: { expected_user_id: 'alice' },
  })
  expect(screen.queryByText(label)).toBeNull()
})
it.each([
  [404, 'other', 'undone', 1],
  [404, 'draft-1', 'discarded', 1],
  [409, 'draft-1', 'undone', 0],
  [410, 'draft-1', 'undone', 0],
] as const)('復原回 %s，不以 %s 的 %s 誤報成功', async (status, id, state, count) => {
  render(<GoalDraftCard ownsSession={ownsSession} draft={draft()} />)
  mockPost.mockResolvedValueOnce(ok).mockRejectedValueOnce({ response: { status } })
  mockGet.mockResolvedValueOnce({ data: { success: true, data: { id, status: state } } })
  fireEvent.press(screen.getByText('確認建立'))
  fireEvent.press(await screen.findByText('復原'))
  await screen.findByText(/復原功能已失效|無法復原|復原期限已過/)
  expect(screen.queryByText('已復原這次變更')).toBeNull()
  expect(mockGet).toHaveBeenCalledTimes(count)
})

it.each([
  ['確認建立', 401, false],
  ['確認建立', 403, false],
  ['放棄', 401, false],
  ['放棄', 403, false],
  ['復原', 401, false],
  ['復原', 403, false],
  ['放棄', 403, true],
  ['復原', 401, true],
] as const)('%s 收到 %s（斷線核對 %s）不回存編輯內容或票證，收合重開不能重送', async (action, status, interrupted) => {
  const update = jest.fn()
  const card = draft()
  const v = render(<GoalDraftCard ownsSession={ownsSession} draft={card} onStateChange={update} />)
  fireEvent.changeText(screen.getByLabelText('目標名稱'), '私人編輯')
  if (action === '復原') {
    mockPost.mockResolvedValueOnce(ok)
    fireEvent.press(screen.getByText('確認建立'))
    await screen.findByText('復原')
  }
  const failure = { response: { status, data: { message: '私人錯誤' } } }
  if (interrupted) mockGet.mockRejectedValueOnce(failure)
  mockPost.mockRejectedValueOnce(interrupted ? new Error('network') : failure)
  fireEvent.press(screen.getByText(action))
  await screen.findByText(/這張卡片已失效/)
  expect(update).toHaveBeenLastCalledWith(card.id, { status: 'denied' })
  expect(mockGet).toHaveBeenCalledTimes(interrupted ? 1 : 0)
  const state = update.mock.calls.at(-1)?.[1]
  v.unmount()
  render(<GoalDraftCard ownsSession={ownsSession} draft={card} state={state} />)
  expect(screen.queryByText(action)).toBeNull()
  expect(screen.queryByText('私人編輯')).toBeNull()
  expect(screen.queryByText('私人錯誤')).toBeNull()
  expect(screen.queryByLabelText('目標名稱')).toBeNull()
})

it.each([
  ['確認建立', '已建立目標'],
  ['放棄', '已放棄這張草稿'],
  ['復原', '已復原這次變更'],
])('%s 暫時 503 且無法核對結果，仍可手動重試', async (action, done) => {
  render(<GoalDraftCard ownsSession={ownsSession} draft={draft()} />)
  if (action === '復原') {
    mockPost.mockResolvedValueOnce(ok)
    fireEvent.press(screen.getByText('確認建立'))
    await screen.findByText('復原')
    mockPost.mockClear()
  }
  mockPost.mockRejectedValueOnce({ response: { status: 503 } }).mockResolvedValueOnce(ok)
  mockGet.mockRejectedValueOnce({ response: { status: 503 } })
  fireEvent.press(screen.getByText(action))
  await screen.findByText('操作失敗，請稍後再試。')
  expect(mockPost).toHaveBeenCalledTimes(1)
  fireEvent.press(screen.getByText(action))
  await screen.findByText(new RegExp(done))
  expect(mockPost).toHaveBeenCalledTimes(2)
})
