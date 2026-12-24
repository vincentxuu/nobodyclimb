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
  extractApiErrorMessage: () => null,
}))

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
