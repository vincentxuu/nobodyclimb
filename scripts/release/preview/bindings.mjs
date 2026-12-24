import { fileURLToPath } from 'node:url'

// 只允許驗收所需的方法與位置。沒有公開監聽埠，也不跟隨轉址或改走公網。
export function previewTransport(env) {
  return async (url, init = {}) => {
    const { origin, pathname, search, hash, username, password } = new URL(url)
    if (username || password || search || hash) throw new Error('非預期的驗證網址')
    const method = init.method ?? 'GET'
    let service
    if (
      origin === 'https://preview.nobodyclimb.cc' &&
      method === 'GET' &&
      /^\/(en|ko|zh-CN)(\/|$)/.test(pathname)
    ) {
      service = env.WEB
    } else if (origin === 'https://api-preview.nobodyclimb.cc') {
      if (method === 'POST' && ['/api/v1/auth/login', '/api/v1/ai/ask'].includes(pathname))
        service = env.API
      if (method === 'GET' && pathname === '/api/v1/ai/quota/me') service = env.API
      if (method === 'GET' && /^\/api\/v1\/ai\/eval-trace(?:\/[\w-]+)?$/.test(pathname))
        service = env.TRACE
    }
    if (!service) throw new Error('未允許的 Preview 驗證目標')
    const res = await service.fetch(url, { ...init, redirect: 'manual' })
    if (res.status >= 300 && res.status < 400) throw new Error('驗證端點意外轉址')
    return res
  }
}

export async function connectPreview(target) {
  if (!['web', 'api'].includes(target)) throw new Error('未知驗證目標')
  const { getPlatformProxy } = await import('wrangler')
  const proxy = await getPlatformProxy({
    configPath: fileURLToPath(new URL(`./${target}.json`, import.meta.url)),
    remoteBindings: true,
    persist: false,
    envFiles: [],
  })
  return { fetch: previewTransport(proxy.env), dispose: () => proxy.dispose() }
}

// 預檢在第一筆產生費用的問答之前完成，不以猜測的管理員權限執行。
export async function checkGoldenAccess(request, token, count) {
  if (!token) throw new Error('評測帳號未登入')
  const headers = { Authorization: `Bearer ${token}` }
  async function read(path) {
    const res = await request('https://api-preview.nobodyclimb.cc/api/v1/ai/' + path, { headers })
    if (!res.ok) throw new Error(`評測預檢 ${path} 失敗（HTTP ${res.status}）`)
    const result = await res.json()
    if (!result.success || !result.data) throw new Error('評測預檢缺少資料')
    return result.data
  }
  if ((await read('eval-trace')).ready !== true) throw new Error('評測帳號未啟用')
  const quota = await read('quota/me')
  if (!Number.isInteger(quota.remaining) || quota.remaining < count || !(quota.token_remaining > 0))
    throw new Error(`評測帳號剩餘配額不足，需 ${count} 題及可用的 token 額度`)
}
