import { fireEvent, render, screen } from '@testing-library/react'
import AdminSkillsPage from '../page'

const mockTrigger = jest.fn()
jest.mock('@/lib/api/admin-ai', () => ({
  useAdminSkills: () => ({ data: [] }),
  useCreateAdminSkill: () => ({}),
  testSkillTrigger: (query: string) => mockTrigger(query),
}))

function submit() {
  render(<AdminSkillsPage />)
  fireEvent.change(screen.getByLabelText('測試提問'), { target: { value: '  你好  ' } })
  fireEvent.click(screen.getByRole('button', { name: '測試' }))
}
it('僅顯示後端實際提供的預設技能', async () => {
  mockTrigger.mockResolvedValueOnce({ matched: [], defaults: ['search'] })
  submit()
  expect(await screen.findByText('未命中情境技能，僅載入預設技能 search')).toBeInTheDocument()
  expect(mockTrigger).toHaveBeenCalledWith('你好')
  fireEvent.change(screen.getByLabelText('測試提問'), { target: { value: '新問題' } })
  expect(screen.queryByText(/僅載入預設技能/)).toBeNull()
})
it('停用所有預設技能時不誤報載入全部', async () => {
  mockTrigger.mockResolvedValueOnce({ matched: [], defaults: [] })
  submit()
  expect(await screen.findByText('沒有可載入的共用技能。')).toBeInTheDocument()
})
it('查詢失敗與未命中分開顯示', async () => {
  mockTrigger.mockRejectedValueOnce(new Error('failure'))
  submit()
  expect(await screen.findByRole('alert')).toHaveTextContent('測試失敗')
  expect(screen.queryByText(/未命中/)).toBeNull()
})
