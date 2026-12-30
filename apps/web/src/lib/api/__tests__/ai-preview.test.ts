import { TextDecoder, TextEncoder } from 'node:util'
import { askAI, askAIStream } from '../ai'
import client from '../client'

jest.mock('../client', () => ({ __esModule: true, default: { post: jest.fn() } }))
jest.mock('../../constants', () => ({ API_BASE_URL: 'https://api.test/api/v1' }))
jest.mock('@nobodyclimb/api-client/web', () => ({ getAccessToken: () => 'token' }))

const draft = {
  id: 'd1',
  operation_id: 'd1',
  module: 'goals',
  approval_token: 'approval',
  expires_at: '2030-01-01T00:00:00Z',
  payload: { action: 'progress', goal_id: 'g1', current_value: 'V3' },
}
const preview = {
  ...draft,
  preview: {
    kind: 'progress',
    target_id: 'g1',
    base_version: 'a'.repeat(64),
    constraints_note: 'active_unchanged',
    rows: [{ key: 'current_value', from: 'V2', to: 'V3', reason: 'progress', default: 'keep' }],
  },
}
const invalid = { ...preview, preview: { ...preview.preview, rows: [] } }

it('JSON 請求啟用預覽，只保留有效預覽與舊版草稿', async () => {
  jest
    .mocked(client.post)
    .mockResolvedValue({ data: { data: { drafts: [preview, invalid, draft] } } })
  const data = await askAI({ query: 'q' })
  expect(client.post).toHaveBeenCalledWith(
    '/ai/ask',
    expect.objectContaining({ supports_preview: true }),
    expect.anything()
  )
  expect(data.drafts).toEqual([preview, draft])
})

it('SSE 預覽事件必須含有效差異，舊 draft 仍可用，done 後忽略卡片', async () => {
  const globals = global as unknown as { TextDecoder: unknown }
  const originalDecoder = globals.TextDecoder
  const originalFetch = global.fetch
  const events = [
    { type: 'preview', preview: draft },
    { type: 'preview', preview: invalid },
    { type: 'preview', preview },
    { type: 'draft', draft },
    { type: 'done', answer: 'ok' },
    { type: 'preview', preview },
  ]
  const value = new TextEncoder().encode(
    events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join('')
  )
  const reader = {
    read: jest.fn().mockResolvedValueOnce({ done: false, value }).mockResolvedValue({ done: true }),
    releaseLock: jest.fn(),
  }
  try {
    globals.TextDecoder = TextDecoder
    global.fetch = jest.fn().mockResolvedValue({ ok: true, body: { getReader: () => reader } })
    const onDraft = jest.fn()
    const onError = jest.fn()
    await askAIStream(
      { query: 'q' },
      jest.fn(),
      jest.fn(),
      onError,
      undefined,
      undefined,
      undefined,
      onDraft
    )
    expect(JSON.parse(String(jest.mocked(global.fetch).mock.calls[0][1]?.body))).toMatchObject({
      supports_preview: true,
    })
    expect(onError).not.toHaveBeenCalled()
    expect(onDraft.mock.calls).toEqual([[preview], [draft]])
  } finally {
    globals.TextDecoder = originalDecoder
    global.fetch = originalFetch
  }
})
