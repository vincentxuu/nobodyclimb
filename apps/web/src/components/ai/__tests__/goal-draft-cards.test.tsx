import type { GoalDraftCard } from '@nobodyclimb/schemas'
import { act, fireEvent, render, screen } from '@testing-library/react'
import {
  checkGoalDraftOutcome,
  confirmGoalDraft,
  discardGoalDraft,
  undoGoalDraft,
} from '@/lib/api/ai'
import { buildChatHistory } from '@/lib/chat/messages'
import { GoalDraftCards } from '../goal-draft-cards'

let mockOwner: { id: string } | null = { id: 'alice' }
jest.mock('@/store/authStore', () => {
  const getState = () => {
    const user = mockOwner
    return { user, status: user ? 'signIn' : 'signOut', isLoading: false }
  }
  return {
    useAuthStore: Object.assign(
      (select: (s: ReturnType<typeof getState>) => unknown) => select(getState()),
      { getState }
    ),
  }
})
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}))

jest.mock('@/lib/api/ai', () => ({
  checkGoalDraftOutcome: jest.fn(),
  confirmGoalDraft: jest.fn(),
  discardGoalDraft: jest.fn(),
  undoGoalDraft: jest.fn(),
  getApiErrorStatus: (err: unknown) =>
    (err as { response?: { status?: number } } | null)?.response?.status ?? null,
}))

// 模擬 axios 錯誤：只帶狀態碼與後端繁中訊息（不應直接顯示給使用者）
function httpError(status: number) {
  return { response: { status, data: { success: false, message: '後端原始訊息' } } }
}

const fixture: GoalDraftCard = {
  id: 'd1',
  module: 'goals',
  operation_id: 'd1',
  approval_token: 'approval',
  payload: { action: 'create', goal_type: 'grade', title: '目標名稱', target: '5.12a' },
  expires_at: new Date(Date.now() + 60000).toISOString(),
}
let draft: GoalDraftCard
beforeEach(() => {
  mockOwner = { id: 'alice' }
  jest.resetAllMocks()
  draft = { ...fixture }
})

it('編輯、確認、復原；聊天歷史僅包含文字', async () => {
  jest.mocked(confirmGoalDraft).mockResolvedValue({ goal_id: 'g1', undo_token: 'undo' })
  const { unmount } = render(<GoalDraftCards drafts={[draft]} />)
  const group = screen.getByRole('group', { name: '建立目標' })
  expect(group).toHaveClass('border-dashed')
  expect(group).toHaveTextContent('草稿 · 確認後才生效')
  expect(group).toHaveTextContent('依據你在對話中提出的目標')
  expect(
    buildChatHistory([{ id: 'm', role: 'assistant', content: '請確認', drafts: [draft] }])
  ).toEqual([{ role: 'assistant', content: '請確認' }])
  fireEvent.change(screen.getByDisplayValue('5.12a'), { target: { value: ' 5.12b ' } })
  const button = screen.getByRole('button', { name: '確認' })
  fireEvent.click(button)
  fireEvent.click(button)
  expect(confirmGoalDraft).toHaveBeenCalledTimes(1)
  expect(confirmGoalDraft).toHaveBeenCalledWith('d1', {
    approval_token: 'approval',
    payload: { ...draft.payload, target: '5.12b' },
  })
  await screen.findByRole('button', { name: '復原' })
  expect(group).toHaveClass('border-solid')
  expect(group).not.toHaveTextContent('確認後才生效')
  expect(group).not.toHaveTextContent('依據你在對話中提出的目標')
  unmount()
  render(<GoalDraftCards drafts={[draft]} />)
  expect(screen.getByDisplayValue('5.12b')).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: '復原' }))
  expect(await screen.findByText('已復原')).toBeInTheDocument()
  expect(undoGoalDraft).toHaveBeenCalledWith('d1', 'undo')
})
it('放棄與過期均不送確認', async () => {
  render(
    <GoalDraftCards drafts={[draft, { ...draft, id: 'd2', expires_at: '2020-01-01T00:00:00Z' }]} />
  )
  expect(screen.getAllByText(/確認後才生效/)).toHaveLength(1)
  expect(screen.getByText('已過期')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '放棄' }))
  expect(await screen.findByText('已放棄')).toBeInTheDocument()
  expect(screen.queryByText(/確認後才生效/)).toBeNull()
  expect(discardGoalDraft).toHaveBeenCalledWith('d1', 'approval')
  expect(confirmGoalDraft).not.toHaveBeenCalled()
})
it('確認失敗保留原草稿，不能直接復原', async () => {
  jest.mocked(confirmGoalDraft).mockRejectedValue(new Error('offline'))
  render(<GoalDraftCards drafts={[draft]} />)
  fireEvent.click(screen.getByRole('button', { name: '確認' }))
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(screen.getByDisplayValue('5.12a')).toBeEnabled()
  expect(screen.queryByRole('button', { name: '復原' })).toBeNull()
})

it.each([
  [410, '這張草稿已過期，請讓 AI 重新產生。', true],
  [409, '這張草稿已在其他地方處理，或目標已有變更。需要的話請讓 AI 重新產生。', false],
  [404, '這張卡片已失效。請到「攀岩目標」查看最新狀態。', false],
])('確認回 %s 時轉為唯讀並顯示在地化訊息', async (status, message, showsExpired) => {
  jest.mocked(confirmGoalDraft).mockRejectedValue(httpError(status))
  render(<GoalDraftCards drafts={[draft]} />)
  fireEvent.click(screen.getByRole('button', { name: '確認' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(message)
  expect(screen.queryByText('後端原始訊息')).toBeNull()
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull()
  expect(screen.queryByRole('button', { name: '放棄' })).toBeNull()
  expect(screen.getByDisplayValue('5.12a')).toBeDisabled()
  expect(screen.queryByText('已過期') !== null).toBe(showsExpired)
})
it('放棄回 409 時轉為唯讀', async () => {
  jest.mocked(discardGoalDraft).mockRejectedValue(httpError(409))
  render(<GoalDraftCards drafts={[draft]} />)
  fireEvent.click(screen.getByRole('button', { name: '放棄' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/已在其他地方處理/)
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull()
})
it.each([
  [409, '目標已有後續修改或已處理過，無法復原。'],
  [410, '復原期限已過，無法復原這次變更。'],
])('復原回 %s 時清掉復原票證，按鈕不再出現', async (status, message) => {
  jest.mocked(confirmGoalDraft).mockResolvedValue({ goal_id: 'g1', undo_token: 'undo' })
  jest.mocked(undoGoalDraft).mockRejectedValue(httpError(status))
  render(<GoalDraftCards drafts={[draft]} />)
  fireEvent.click(screen.getByRole('button', { name: '確認' }))
  fireEvent.click(await screen.findByRole('button', { name: '復原' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(message)
  expect(screen.queryByRole('button', { name: '復原' })).toBeNull()
  expect(screen.getByText('已確認')).toBeInTheDocument()
  expect(undoGoalDraft).toHaveBeenCalledTimes(1)
})
it('其他錯誤（如 500）維持可編輯並顯示通用訊息', async () => {
  jest.mocked(confirmGoalDraft).mockRejectedValue(httpError(500))
  render(<GoalDraftCards drafts={[draft]} />)
  fireEvent.click(screen.getByRole('button', { name: '確認' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('操作失敗，請稍後再試')
  expect(screen.queryByText('後端原始訊息')).toBeNull()
  expect(screen.getByDisplayValue('5.12a')).toBeEnabled()
})
it('到期時間無法解析時視為已過期', () => {
  render(<GoalDraftCards drafts={[{ ...draft, expires_at: 'not-a-date' }]} />)
  expect(screen.queryByText(/確認後才生效/)).toBeNull()
  expect(screen.getByText('已過期')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull()
})
it('目標類型選單使用專屬標籤', () => {
  render(<GoalDraftCards drafts={[draft]} />)
  expect(screen.getByRole('combobox', { name: '目標類型' })).toBeInTheDocument()
})

it('未設定進度時顯示空值，編輯即時更新預覽，確認僅送出整理過的進度', async () => {
  jest.mocked(confirmGoalDraft).mockResolvedValue({ goal_id: 'g1', undo_token: 'undo' })
  const card: GoalDraftCard = {
    ...draft,
    payload: { action: 'progress', goal_id: 'g1', current_value: 'V3' },
    preview: {
      kind: 'progress',
      target_id: 'g1',
      base_version: 'a'.repeat(64),
      constraints_note: 'active_unchanged',
      rows: [{ key: 'current_value', from: null, to: 'V3', reason: 'progress', default: 'keep' }],
    },
  }
  render(<GoalDraftCards drafts={[card]} />)
  expect(screen.getByText('依據你的要求與原目標紀錄')).toBeInTheDocument()
  expect(screen.getByText('尚未設定')).toBeInTheDocument()
  expect(screen.getByText('V3')).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('編輯新進度'), { target: { value: ' V4 ' } })
  expect(screen.getByText('V4')).toBeInTheDocument()
  expect(screen.queryByText('V3')).toBeNull()
  expect(confirmGoalDraft).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '確認' }))
  expect(await screen.findByRole('button', { name: '復原' })).toBeEnabled()
  expect(confirmGoalDraft).toHaveBeenCalledWith('d1', {
    approval_token: 'approval',
    payload: { action: 'progress', goal_id: 'g1', current_value: 'V4' },
  })
  expect(screen.queryByText('尚未設定')).toBeNull()
  expect(screen.queryByLabelText('編輯新進度')).toBeNull()
  expect(screen.getByLabelText('目前進度')).toBeDisabled()
  jest.mocked(undoGoalDraft).mockResolvedValue(undefined)
  fireEvent.click(screen.getByRole('button', { name: '復原' }))
  expect(await screen.findByText('已復原')).toBeInTheDocument()
  expect(screen.queryByLabelText('目前進度')).toBeNull()
  expect(screen.queryByLabelText('編輯新進度')).toBeNull()
})

it('達成目標顯示在地化狀態，版本衝突時移除失效預覽及操作', async () => {
  jest.mocked(confirmGoalDraft).mockRejectedValue(httpError(409))
  const card: GoalDraftCard = {
    ...draft,
    payload: { action: 'achieve', goal_id: 'g1' },
    preview: {
      kind: 'achieve',
      target_id: 'g1',
      base_version: 'a'.repeat(64),
      constraints_note: 'active_unchanged',
      rows: [{ key: 'status', from: 'active', to: 'achieved', reason: 'achieve', default: 'keep' }],
    },
  }
  render(<GoalDraftCards drafts={[card]} />)
  expect(screen.getByText('依據你的要求與原目標紀錄')).toBeInTheDocument()
  expect(screen.getByText('進行中')).toBeInTheDocument()
  expect(screen.getByText('已達成')).toBeInTheDocument()
  expect(screen.getByText('確認後將把這個目標標記為已達成。')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '確認' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/目標已有變更/)
  expect(screen.queryByText('依據你的要求與原目標紀錄')).toBeNull()
  expect(screen.queryByText('進行中')).toBeNull()
  expect(screen.queryByText('確認後將把這個目標標記為已達成。')).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
})

it('變更難度時逐欄提醒，允許保留備註中的起點且不自動改字', async () => {
  jest.mocked(confirmGoalDraft).mockResolvedValue({ goal_id: 'g1', undo_token: 'undo' })
  draft.payload = {
    action: 'create',
    goal_type: 'grade',
    title: '挑戰 5.11b',
    target: '5.11b',
    notes: '起點是 5.11b',
  }
  render(<GoalDraftCards drafts={[draft]} />)
  const target = screen.getByDisplayValue('5.11b')
  expect(screen.queryByText(/仍提到/)).toBeNull()
  fireEvent.change(target, { target: { value: '5.11c' } })
  expect(screen.getByText(/目標名稱仍提到/)).toBeVisible()
  expect(screen.getByText(/備註仍提到/)).toBeVisible()
  expect(confirmGoalDraft).not.toHaveBeenCalled()
  fireEvent.change(screen.getByDisplayValue('挑戰 5.11b'), { target: { value: '挑戰 5.11c' } })
  expect(screen.queryByText(/目標名稱仍提到/)).toBeNull()
  expect(screen.getByText(/備註仍提到/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '確認' }))
  await screen.findByRole('button', { name: '復原' })
  expect(screen.queryByText(/仍提到/)).toBeNull()
  expect(confirmGoalDraft).toHaveBeenCalledWith('d1', {
    approval_token: 'approval',
    payload: { ...draft.payload, title: '挑戰 5.11c', target: '5.11c' },
  })
})

it.each([
  ['V1', 'V10'],
  ['5.11', '5.11b'],
  ['5.11b', '5X11b'],
  ['6A', '6A+'],
])('不將 %s 誤判為 %s 的完整難度', (target, title) => {
  draft.payload = { action: 'create', goal_type: 'grade', title, target }
  render(<GoalDraftCards drafts={[draft]} />)
  fireEvent.change(screen.getByDisplayValue(target), { target: { value: 'V5' } })
  expect(screen.queryByText(/仍提到/)).toBeNull()
})

it.each(['確認', '放棄', '復原'])('帳號切換尚未重繪時不可送出%s', async (label) => {
  jest.mocked(confirmGoalDraft).mockResolvedValue({ goal_id: 'g', undo_token: 'alice-undo' })
  render(<GoalDraftCards drafts={[draft]} />)
  if (label === '復原') {
    fireEvent.click(screen.getByRole('button', { name: '確認' }))
    await screen.findByRole('button', { name: '復原' })
    jest.mocked(confirmGoalDraft).mockClear()
  }
  mockOwner = { id: 'bob' }
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: label }))
  })
  expect(confirmGoalDraft).not.toHaveBeenCalled()
  expect(discardGoalDraft).not.toHaveBeenCalled()
  expect(undoGoalDraft).not.toHaveBeenCalled()
})

it('登出後不交付延遲的復原票證，舊卡也不能在別的帳號顯示', async () => {
  let finish!: () => void
  jest.mocked(confirmGoalDraft).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ goal_id: 'g', undo_token: 'alice-undo' })
      })
  )
  const view = render(<GoalDraftCards drafts={[draft]} />)
  fireEvent.click(screen.getByRole('button', { name: '確認' }))
  mockOwner = null
  await act(async () => {
    finish()
  })
  expect(screen.queryByRole('button', { name: '復原' })).toBeNull()
  view.unmount()
  mockOwner = { id: 'bob' }
  render(<GoalDraftCards drafts={[draft]} />)
  expect(screen.queryByDisplayValue('目標名稱')).toBeNull()
})

it.each([
  'undo',
  'discard',
] as const)('回應中斷後核對 %s 結果，只顯示已完成的操作', async (action) => {
  const error = new Error('offline')
  jest.mocked(checkGoalDraftOutcome).mockResolvedValueOnce(true)
  render(<GoalDraftCards drafts={[draft]} />)
  if (action === 'undo') {
    jest.mocked(confirmGoalDraft).mockResolvedValueOnce({ goal_id: 'g', undo_token: 'undo' })
    fireEvent.click(screen.getByRole('button', { name: '確認' }))
    jest.mocked(undoGoalDraft).mockRejectedValueOnce(error)
    fireEvent.click(await screen.findByRole('button', { name: '復原' }))
  } else {
    jest.mocked(discardGoalDraft).mockRejectedValueOnce(error)
    fireEvent.click(screen.getByRole('button', { name: '放棄' }))
  }
  expect(await screen.findByText(action === 'undo' ? '已復原' : '已放棄')).toBeInTheDocument()
  expect(checkGoalDraftOutcome).toHaveBeenCalledWith('alice', 'd1', action, error)
  expect(screen.queryByRole('button', { name: '復原' })).toBeNull()
})
it('核對放棄結果期間切換帳號，不交付晚到結果', async () => {
  let finish!: () => void
  jest.mocked(checkGoalDraftOutcome).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(true)
      })
  )
  jest.mocked(discardGoalDraft).mockRejectedValueOnce(httpError(409))
  render(<GoalDraftCards drafts={[draft]} />)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '放棄' }))
  })
  mockOwner = { id: 'bob' }
  await act(async () => {
    finish()
  })
  expect(screen.queryByText('已放棄')).toBeNull()
})

it.each([
  ['確認', 401, false],
  ['確認', 403, false],
  ['放棄', 401, false],
  ['放棄', 403, false],
  ['復原', 401, false],
  ['復原', 403, false],
  ['放棄', 403, true],
  ['復原', 401, true],
] as const)('%s 收到 %s（斷線核對 %s）後關閉卡片，收合重開也不能讀取或重送', async (action, status, interrupted) => {
  const view = render(<GoalDraftCards drafts={[draft]} />)
  fireEvent.change(screen.getByDisplayValue('5.12a'), { target: { value: '5.13a' } })
  if (action === '復原') {
    jest
      .mocked(confirmGoalDraft)
      .mockResolvedValueOnce({ goal_id: 'g', undo_token: 'PRIVATE_UNDO' })
    fireEvent.click(screen.getByRole('button', { name: '確認' }))
    await screen.findByRole('button', { name: '復原' })
  }
  const failure = interrupted ? new Error('network') : httpError(status)
  if (interrupted) jest.mocked(checkGoalDraftOutcome).mockRejectedValueOnce(httpError(status))
  if (action === '確認') jest.mocked(confirmGoalDraft).mockRejectedValueOnce(failure)
  if (action === '放棄') jest.mocked(discardGoalDraft).mockRejectedValueOnce(failure)
  if (action === '復原') jest.mocked(undoGoalDraft).mockRejectedValueOnce(failure)
  fireEvent.click(screen.getByRole('button', { name: action }))
  const expectRevoked = () => {
    expect(screen.queryByDisplayValue('5.13a')).toBeNull()
    expect(screen.queryByText('目標名稱')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByRole('alert')).toHaveTextContent('這張卡片已失效')
  }
  await screen.findByRole('alert')
  expectRevoked()
  view.unmount()
  render(<GoalDraftCards drafts={[draft]} />)
  expectRevoked()
  expect(checkGoalDraftOutcome).toHaveBeenCalledTimes(interrupted ? 1 : 0)
})
