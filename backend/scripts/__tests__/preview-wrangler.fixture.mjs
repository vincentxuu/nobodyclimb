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
        return ok({ pipeline_trace: {} })
      }
      if (url.endsWith('/ask')) {
        console.log('ask:' + JSON.parse(body).eval_mode)
        if (++asks === 2) return new Response('', { status: 401 })
        if (asks > 2 && logins !== 2) return new Response('', { status: 403 })
        if (process.argv.includes('--red-team')) return new Response('guardrail', { status: 400 })
        return ok({ query_id: 'fixture', answer: '無相關結果' })
      }
      throw new Error('非預期的請求')
    },
  }
  return { env: { API: service, TRACE: service }, dispose: () => console.log('disposed') }
}
