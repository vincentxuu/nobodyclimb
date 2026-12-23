import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkGoldenAccess, previewTransport } from './preview/bindings.mjs'

const api = 'https://api-preview.nobodyclimb.cc/api/v1'
const trace = api + '/ai/eval-trace'
const bound = (target) => ({
  fetch: async (_, init) => {
    assert.equal(init.redirect, 'manual')
    return new Response(target)
  },
})

test('服務綁定限定 Preview 的來源、請求方法與私有日誌入口', async () => {
  const request = previewTransport({ WEB: bound('web'), API: bound('api'), TRACE: bound('trace') })
  assert.equal(await (await request('https://preview.nobodyclimb.cc/en/search')).text(), 'web')
  assert.equal(await (await request(api + '/ai/ask', { method: 'POST' })).text(), 'api')
  assert.equal(await (await request(trace + '/id')).text(), 'trace')
  for (const url of [
    api + '/admin/ai/logs/id',
    api + '/ai/ask',
    trace + '?id=1',
    trace.replace('-preview', ''),
    trace.replace('https:', 'http:'),
  ])
    await assert.rejects(request(url))
  await assert.rejects(request(trace, { method: 'POST' }))
  const redirect = previewTransport({
    TRACE: { fetch: async () => Response.redirect('https://example.org') },
  })
  await assert.rejects(redirect(trace), /轉址/)
})

test('評測前先確認身份、剩餘題數與 token，未達條件不送出問答', async () => {
  const run = (ready, remaining, tokens) =>
    checkGoldenAccess(
      async (url, init) => {
        assert.equal(init.headers.Authorization, 'Bearer test')
        assert.ok([trace, api + '/ai/quota/me'].includes(url))
        return Response.json({
          success: true,
          data: url === trace ? { ready } : { remaining, token_remaining: tokens },
        })
      },
      'test',
      39
    )
  await assert.rejects(run(false, 39, 500), /未啟用/)
  await assert.rejects(run(true, 38, 500), /不足/)
  await assert.rejects(run(true, 39, 0), /不足/)
  await run(true, 39, 500)
})
