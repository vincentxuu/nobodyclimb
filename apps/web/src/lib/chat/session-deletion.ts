// 同頁的小窗和全頁共用訂閱。跨分頁只送刪除通知，不保存對話或票證。
interface Deletion {
  userId: string
  sessionId: string
}
const listeners = new Set<(event: Deletion) => void>()
let channel: BroadcastChannel | undefined

function openChannel() {
  try {
    return new BroadcastChannel('nobodyclimb:chat-session-deleted')
  } catch {
    // 瀏覽器不支援或禁止跨頁通訊時，仍同步目前頁面的視窗。
    return undefined
  }
}

function notify(event: Deletion) {
  for (const listener of listeners) listener(event)
}

export function onSessionDeleted(userId: string, remove: (id: string) => void) {
  const listener = (event: Deletion) => {
    if (event?.userId === userId && typeof event.sessionId === 'string' && event.sessionId) {
      remove(event.sessionId)
    }
  }
  listeners.add(listener)
  if (!channel) {
    channel = openChannel()
    if (channel) channel.onmessage = ({ data }) => notify(data)
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      channel?.close()
      channel = undefined
    }
  }
}

export function publishSessionDeleted(userId: string, sessionId: string) {
  const event = { userId, sessionId }
  notify(event)
  // 等待 DELETE 回應期間，發起者可能已經卸載。
  const sender = channel ?? openChannel()
  try {
    sender?.postMessage(event)
  } catch {
    // 伺服器已確認刪除。傳送通知失敗不應顯示刪除失敗。
  } finally {
    if (sender !== channel) sender?.close()
  }
}
