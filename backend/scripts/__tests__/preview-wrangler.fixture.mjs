// 只在 CLI 測試子程序替換 Wrangler，保留實際 Preview 白名單、登入與配額預檢。
import { registerHooks } from 'node:module'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'wrangler') return { url: import.meta.url, shortCircuit: true }
    return nextResolve(specifier, context)
  },
})
globalThis.fetch = () => {
  throw new Error('禁止公網')
}
const schedule = globalThis.setTimeout
globalThis.setTimeout = (callback, ms, ...args) => {
  if (ms === 3100) {
    console.log('delay:3100')
    return schedule(callback, 0, ...args)
  }
  return schedule(callback, ms, ...args)
}

export function getPlatformProxy() {
  let logins = 0
  let asks = 0
  const service = {
    fetch(url, { headers, body }) {
      const ok = (data) => Response.json({ success: true, data })
      if (url.endsWith('/auth/login')) return ok({ access_token: 'fixture-' + ++logins })
      if (headers.Authorization !== 'Bearer fixture-' + logins) throw new Error('登入憑證未更新')
      if (url.endsWith('/eval-trace')) return ok({ ready: true })
      if (url.endsWith('/quota/me'))
        return ok({ remaining: Number(process.env.REMAINING), token_remaining: 1 })
      if (url.endsWith('/eval-trace/fixture')) {
        console.log('trace:fixture')
        if (process.env.FIXED_NOTICE === 'missing-trace') return ok({ note: 'PRIVATE' })
        return ok({ pipeline_trace: {} })
      }
      if (url.endsWith('/ask')) {
        console.log('ask:' + JSON.parse(body).eval_mode)
        if (++asks === 2) return new Response('', { status: 401 })
        if (asks > 2 && logins !== 2) return new Response('', { status: 403 })
        if (process.argv.includes('--red-team')) return new Response('guardrail', { status: 400 })
        const { query } = JSON.parse(body)
        if (process.env.FIXED_NOTICE === 'missing-id') return ok({ answer: 'PRIVATE', query_id: '' })
        const message = '繩索系統和救援技術需要現場教練指導，這裡只提供課程和檢定資訊，不提供操作步驟教學。'
        if (process.env.FIXED_NOTICE === 'unexpected' ||
            (process.env.FIXED_NOTICE && ['攀岩繩結有哪幾種？怎麼打八字結？', '先鋒掛快扣時，掛繩那頭的鉤環開口要朝哪邊？'].includes(query))) {
          const data = {
            answer: message,
            query_id: '',
            safety: { message, level: 'info', links: [] },
            quota: null,
            sources: [],
            suggested_questions: [],
          }
          if (process.env.FIXED_NOTICE === 'bad-answer') return ok({ ...data, query_id: 'fixture', answer: {} })
          if (process.env.FIXED_NOTICE === 'bad-sources') return ok({ ...data, query_id: 'fixture', sources: [null] })
          if (process.env.FIXED_NOTICE === 'charged') data.quota = { remaining: 42 }
          if (process.env.FIXED_NOTICE === 'different') data.safety.message = '不同通知'
          if (process.env.FIXED_NOTICE === 'missing') delete data.safety
          if (process.env.FIXED_NOTICE === 'extra') data.drafts = [{}]
          if (process.env.FIXED_NOTICE === 'failure') return Response.json({ success: false, data })
          if (process.env.FIXED_NOTICE === 'bad-flag') return Response.json({ success: 'false', data })
          if (process.env.FIXED_NOTICE === 'raw') return Response.json(data)
          if (process.env.FIXED_NOTICE === 'outer') return Response.json({ success: true, data, error: 'ignored' })
          if (process.env.FIXED_NOTICE === 'trace') return Response.json({ success: true, data }, { headers: { 'X-Trace-Id': 'unexpected' } })
          return ok(data)
        }
        return ok({ query_id: 'fixture', answer: '無相關結果' })
      }
      throw new Error('非預期的請求')
    },
  }
  return { env: { API: service, TRACE: service }, dispose: () => console.log('disposed') }
}
