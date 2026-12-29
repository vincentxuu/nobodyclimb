import { AUTH_KEYS } from '@nobodyclimb/constants'
import { getAccessToken } from '@/lib/utils/tokenStorage'

// 只用 sub 判斷是否該丟棄舊畫面，絕不據此登入或授權。登入仍由 /auth/me 驗證。
function subject(token: string): string | null {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const { sub } = JSON.parse(atob(payload))
    return typeof sub === 'string' ? sub : null
  } catch {
    return null
  }
}

export function watchAccountChange(currentUser: () => string | undefined, invalidate: () => void) {
  let invalidated = false
  function check() {
    const id = currentUser()
    if (!id || invalidated) return
    const token = getAccessToken()
    if (token && subject(token) === id) return
    invalidated = true
    // 重新載入前移除前一位的對話識別碼，避免用新帳號要求舊對話。
    const url = new URL(window.location.href)
    if (/\/chat\/?$/.test(url.pathname)) {
      url.searchParams.delete('session')
      url.searchParams.delete('expand')
      url.searchParams.set('new', '1')
      window.history.replaceState(window.history.state, '', url)
    }
    invalidate()
  }
  function onStorage(event: StorageEvent) {
    // 不採用事件內的舊值。另一頁可能已連續登出、登入或只刷新同帳號的 token。
    if (event.key === null || event.key === `ls_${AUTH_KEYS.ACCESS_TOKEN}`) check()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener('focus', check)
  window.addEventListener('pageshow', check)
  document.addEventListener('visibilitychange', check)
  // 另一頁可能在本頁等待 /auth/me 期間已切換帳號。
  check()
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener('focus', check)
    window.removeEventListener('pageshow', check)
    document.removeEventListener('visibilitychange', check)
  }
}
