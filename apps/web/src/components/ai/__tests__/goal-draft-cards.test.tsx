import type { GoalDraftCard } from '@nobodyclimb/schemas'
import { fireEvent, render, screen } from '@testing-library/react'
import { confirmGoalDraft, discardGoalDraft, undoGoalDraft } from '@/lib/api/ai'
import { buildChatHistory } from '@/lib/chat/messages'
import { GoalDraftCards } from '../goal-draft-cards'

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}))

jest.mock('@/lib/api/ai', () => ({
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
  jest.resetAllMocks()
  draft = { ...fixture }
})

it('編輯、確認、復原；聊天歷史僅包含文字', async () => {
  jest.mocked(confirmGoalDraft).mockResolvedValue({ goal_id: 'g1', undo_token: 'undo' })
  const { unmount } = render(<GoalDraftCards drafts={[draft]} />)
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
  expect(screen.getByText('已過期')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '放棄' }))
  expect(await screen.findByText('已放棄')).toBeInTheDocument()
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
  [404, '這張草稿或相關目標已不存在。', false],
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
  expect(screen.getByText('已過期')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '確認' })).toBeNull()
})
it('目標類型選單使用專屬標籤', () => {
  render(<GoalDraftCards drafts={[draft]} />)
  expect(screen.getByRole('combobox', { name: '目標類型' })).toBeInTheDocument()
})
