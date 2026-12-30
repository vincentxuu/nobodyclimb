import { act, render, screen, within } from '@testing-library/react'
import AdminAILogDetailPage from '../page'

const mockDetail = jest.fn()
jest.mock('@/lib/api/admin-ai', () => ({ useAILogDetail: () => mockDetail() }))
jest.mock('@/components/ai/ChatMessage', () => ({ MarkdownContent: () => null }))
jest.mock('@/i18n/navigation', () => ({ Link: 'a' }))

async function show(trace: Record<string, unknown>) {
  mockDetail.mockReturnValue({
    data: { id: 'log', created_at: '2026-12-27T01:10:00Z', pipeline_trace: trace },
  })
  const params = Promise.resolve({ logId: 'log' })
  await act(async () => {
    render(<AdminAILogDetailPage params={params} />)
  })
}

it('直達子助理沒有回合明細時仍顯示內建提示與原因', async () => {
  await show({
    strategy: 'agent',
    routing: { skills: ['coaching'] },
    skill_context: {
      estimated_tokens: 0,
      entries: [{ index: 0, mode: 'builtin', reason: 'missing' }],
    },
  })
  expect(screen.getByText('Agent')).toBeInTheDocument()
  expect(screen.getByText('coaching')).toBeInTheDocument()
  expect(screen.getByText('內建提示')).toBeInTheDocument()
  expect(screen.getByText('找不到正文')).toBeInTheDocument()
  expect(screen.getByText('約 0 tokens')).toBeInTheDocument()
})

it('按路由索引對應各技能，分開顯示降級與略過原因，不印出其他欄位', async () => {
  await show({
    strategy: 'agent',
    routing: { skills: ['goals', 'data', 'search'] },
    skill_context: {
      estimated_tokens: 120,
      entries: [
        { index: 1, mode: 'body', body: '不應顯示' },
        { index: 0, mode: 'summary', reason: 'body_limit' },
        { index: 2, mode: 'omitted', reason: 'unavailable', omission: 'section_limit' },
      ],
    },
  })
  const rows = screen.getAllByRole('listitem')
  expect(within(rows[0]).getByText('data')).toBeInTheDocument()
  expect(within(rows[0]).getByText('正文')).toBeInTheDocument()
  expect(within(rows[1]).getByText('goals')).toBeInTheDocument()
  expect(within(rows[1]).getByText('摘要')).toBeInTheDocument()
  expect(rows[1]).toHaveTextContent('正文超過單份上限')
  expect(rows[2]).toHaveTextContent('略過')
  expect(rows[2]).toHaveTextContent('正文讀取失敗')
  expect(rows[2]).toHaveTextContent('摘要超過技能區剩餘額度')
  expect(screen.queryByText(/不應顯示/)).toBeNull()
})

it('路由缺少技能名稱時仍能區分正文與摘要額度', async () => {
  await show({
    strategy: 'agent',
    skill_context: {
      estimated_tokens: 12,
      entries: [{ index: 1, mode: 'omitted', reason: 'section_limit', omission: 'summary_limit' }],
    },
  })
  expect(screen.getByText('技能 2')).toBeInTheDocument()
  expect(screen.getByRole('listitem')).toHaveTextContent('正文超過技能區剩餘額度')
  expect(screen.getByRole('listitem')).toHaveTextContent('摘要超過單份上限')
})

it.each([
  { strategy: 'agent' },
  { strategy: 'agent', skill_context: { entries: [] } },
  { strategy: 'pipeline' },
])('舊版或沒有技能的日誌不顯示空卡 %#', async (trace) => {
  await show(trace)
  expect(screen.getByText('日誌詳情')).toBeInTheDocument()
  expect(screen.queryByText('技能載入')).toBeNull()
})

it('伺服器收件不視為已確認，狀態依草稿歷史，僅顯示固定分類', async () => {
  const drafts = ['a', 'b', 'c', 'd', 'e'].map((draft_id) => ({
    module: 'goals',
    draft_id: 'PRIVATE' + draft_id,
    delivery: 'queued',
  }))
  await show({
    strategy: 'agent',
    guard: { reason: 'PRIVATE' },
    drafts,
    draft_history: ['pending', 'confirmed', 'discarded', 'undone'].map((status, i) => ({
      draft_id: drafts[i].draft_id,
      status,
      expires_at: '2000-01-01T00:00:00Z',
    })),
  })
  expect(screen.getAllByText('伺服器已收件')).toHaveLength(5)
  for (const t of ['已過期', '已確認', '已捨棄', '已復原', '狀態無法查證', '已觸發輸出檢查'])
    expect(screen.getByText(t)).toBeInTheDocument()
  expect(document.body.textContent).not.toContain('PRIVATE')
})
it('遮蔽後的工具呼叫仍能區別成功、失敗及拒絕', async () => {
  await show({
    strategy: 'agent',
    redacted: true,
    guard: { reason: 'too_short' },
    turn_traces: [
      {
        turn: 1,
        model: 'redacted',
        usedFallback: false,
        llmDurationMs: 3,
        tools: ['success', 'error', 'rejected'].map((outcome) => ({
          name: 'redacted',
          durationMs: 12,
          outcome,
        })),
      },
    ],
  })
  for (const t of ['回答過短', '成功', '失敗', '已拒絕', '模型名稱已隱藏'])
    expect(screen.getByText(t)).toBeInTheDocument()
})

it('目標操作歷程依台灣時間顯示建立、確認、復原和捨棄，僅列白名單修改欄位', async () => {
  const history = [
    {
      action: 'create',
      status: 'confirmed',
      confirmed_at: '2026-12-27T16:02:00.000Z',
      edit_summary: {
        editable_count: 5,
        changed_fields: ['title', 'target_date'],
        notes: 'PRIVATE',
      },
    },
    {
      action: 'progress',
      status: 'undone',
      confirmed_at: '2026-12-27T16:03:00Z',
      undone_at: '2026-12-27T16:04:00Z',
      edit_summary: null,
    },
    { action: 'achieve', status: 'discarded', discarded_at: '2026-12-27T16:05:00Z' },
    {
      action: 'progress',
      status: 'confirmed',
      edit_summary: { editable_count: 1, changed_fields: [] },
    },
  ].map((row, index) => ({
    ...row,
    draft_id: 'PRIVATE' + index,
    created_at: '2026-12-27T16:00:00Z',
    payload: 'PRIVATE',
    snapshot: 'PRIVATE',
    approval_token: 'PRIVATE',
  }))
  await show({
    strategy: 'agent',
    drafts: history.map(({ draft_id }) => ({ module: 'goals', draft_id, delivery: 'queued' })),
    draft_history: history,
  })
  const rows = screen.getAllByRole('listitem')
  expect(rows[0]).toHaveTextContent('新增目標')
  expect(rows[0]).toHaveTextContent('起草 2026/12/28 00:00:00')
  expect(rows[0]).toHaveTextContent('確認 2026/12/28 00:02:00')
  expect(rows[0]).toHaveTextContent('修改 2 / 5 項（目標名稱、目標日期）')
  expect(rows[1]).toHaveTextContent('更新進度')
  expect(rows[1]).toHaveTextContent('確認 2026/12/28 00:03:00')
  expect(rows[1]).toHaveTextContent('復原 2026/12/28 00:04:00')
  expect(rows[1]).not.toHaveTextContent('修改')
  expect(rows[2]).toHaveTextContent('標記達成')
  expect(rows[2]).toHaveTextContent('捨棄 2026/12/28 00:05:00')
  expect(rows[3]).toHaveTextContent('修改 0 / 1 項')
  expect(document.body.innerHTML).not.toContain('PRIVATE')
})

it('缺少資料、無效時間和未知分類不顯示錯誤歷程或原始內容', async () => {
  const history = [
    { action: 'PRIVATE', status: '__proto__', created_at: 'PRIVATE' },
    {
      action: 'create',
      status: 'confirmed',
      confirmed_at: 'PRIVATE',
      edit_summary: { editable_count: 5, changed_fields: ['notes', 'PRIVATE'] },
    },
    {
      action: 'progress',
      status: 'confirmed',
      edit_summary: { editable_count: 1, changed_fields: ['title'] },
    },
    {
      action: 'create',
      status: 'confirmed',
      edit_summary: { editable_count: 'PRIVATE', changed_fields: [] },
    },
    {
      action: 'create',
      status: 'pending',
      edit_summary: { editable_count: 5, changed_fields: ['notes'] },
    },
  ].map((row, index) => ({ ...row, draft_id: 'PRIVATE' + index }))
  await show({
    strategy: 'agent',
    drafts: history.map(({ draft_id }) => ({ module: 'goals', draft_id, delivery: 'PRIVATE' })),
    draft_history: history,
  })
  expect(screen.getAllByText('狀態無法查證')).toHaveLength(2)
  expect(screen.queryByText('傳送失敗')).toBeNull()
  expect(screen.queryByText('待確認')).toBeNull()
  expect(screen.queryByText(/修改 \d|Invalid Date/)).toBeNull()
  expect(document.body.innerHTML).not.toContain('PRIVATE')
})

it('忽略遺漏識別碼或其他模組的舊資料，進度只顯示欄位名稱', async () => {
  await show({
    strategy: 'agent',
    drafts: [
      null,
      { module: 'goals' },
      { module: 'other', draft_id: 'PRIVATE' },
      { module: 'goals', draft_id: 'PRIVATE', delivery: 'failed' },
    ],
    draft_history: [
      null,
      {
        draft_id: 'PRIVATE',
        action: 'progress',
        status: 'confirmed',
        edit_summary: {
          editable_count: 1,
          changed_fields: ['current_value'],
          current_value: 'PRIVATE',
        },
      },
    ],
  })
  expect(screen.getByRole('listitem')).toHaveTextContent('修改 1 / 1 項（目前進度）')
  expect(screen.getByText('傳送失敗')).toBeInTheDocument()
  expect(screen.queryByText('台灣時間')).toBeNull()
  expect(document.body.innerHTML).not.toContain('PRIVATE')
})

it('攔下的草稿標示未送出，只顯示載入的內建目標工具及固定分類', async () => {
  await show({
    strategy: 'agent',
    redacted: true,
    routing: { tools: ['list_goals', 'draft_goal_change', 'PRIVATE__read'] },
    guard: { reason: 'weight_guard', original: 'PRIVATE' },
    drafts: [{ module: 'goals', draft_id: 'PRIVATE', delivery: 'blocked' }],
    draft_history: [{ draft_id: 'PRIVATE', status: 'pending', expires_at: '2099-01-01T00:00:00Z' }],
  })
  expect(screen.getByText('體重建議')).toBeInTheDocument()
  expect(screen.getByText('已攔截，未送出')).toBeInTheDocument()
  expect(screen.getByText('查詢目標、起草攀岩目標')).toBeInTheDocument()
  expect(screen.queryByText(/狀態無法查證|收件狀態不明|待確認|伺服器已收件/)).toBeNull()
  expect(document.body.innerHTML).not.toContain('PRIVATE')
})
it('有目標技能卻未載入工具時，可區分未載入與舊的未追蹤資料', async () => {
  await show({ strategy: 'agent', redacted: true, routing: { skills: ['goals'], tools: [] } })
  expect(screen.getByText('未載入目標工具')).toBeInTheDocument()
})
