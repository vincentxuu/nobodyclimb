import type { AIAskRequest, AIChatMessage, AISource } from '../../types'
import { injectRouteLinks } from './documents'

type StoredMessage = AIChatMessage & { sources: string | null }

// 舊回答可能只有純文字。只補同一則回答中實際出現且能唯一對應的路線，
// 來源可能還有未推薦的候選，且來源 id 可能是索引文件 id，必須以路線網址為準。
function linkedContent({ role, content, sources }: StoredMessage): string {
  if (role !== 'assistant' || !sources) return content
  try {
    const parsed: unknown = JSON.parse(sources)
    if (!Array.isArray(parsed)) return content
    const routes = parsed.filter(
      (s): s is AISource =>
        s?.type === 'route' &&
        typeof s.title === 'string' &&
        s.title.trim().length > 0 &&
        typeof s.url === 'string' &&
        /^\/crag\/[^/\s]+\/route\/[^/?#\s)]+$/.test(s.url)
    )
    return injectRouteLinks(content, routes)
  } catch {
    return content
  }
}

/** 換一批使用整段對話，避免超過模型歷史視窗後又從第一批開始。 */
export async function routeHistory(
  db: D1Database,
  request: AIAskRequest,
  userId: string | null | undefined
): Promise<AIChatMessage[]> {
  const fallback = request.chat_history ?? []
  if (!request.session_id || !userId) return fallback

  try {
    const { results } = await db
      .prepare(
        `SELECT m.role, m.content,
                CASE WHEN m.role = 'assistant' AND m.content NOT LIKE '%](/crag/%/route/%'
                     THEN m.sources END AS sources
         FROM chat_messages m JOIN chat_sessions s ON s.id = m.session_id
         WHERE m.session_id = ? AND s.user_id = ?
         ORDER BY m.created_at ASC, m.rowid ASC`
      )
      .bind(request.session_id, userId)
      .all<StoredMessage>()
    if (!results.length) return fallback

    // saveTurn 通常在回答後才寫入。重新生成時要移除將被取代的問答。
    if (request.regenerate && results.at(-1)?.role === 'assistant') results.pop()
    const last = results.at(-1)
    if (last?.role === 'user' && last.content === request.query) results.pop()
    return results.map((row) => ({ role: row.role, content: linkedContent(row) }))
  } catch {
    // 歷史讀取失敗時仍可依本次請求內的最近幾輪換批。
    return fallback
  }
}
