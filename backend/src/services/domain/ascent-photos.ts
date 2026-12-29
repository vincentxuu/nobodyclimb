import type { Env } from '../../types'

export function photoKey(id: string) {
  return `ascents/${id}`
}

// 收回讀取權後才刪檔。R2 暫時失敗時不清除佇列，下次排程仍可重試。
export async function cleanupAscentPhotos(env: Env, ascentId?: string) {
  if (!env.ASCENT_PHOTOS) return
  const db = env.DB
  if (!ascentId) {
    await db
      .prepare(`UPDATE ascent_photos SET state='deleting', expires_at=0
      WHERE state IN ('uploading','pending') AND expires_at<=unixepoch()`)
      .run()
  }
  const rows = await (ascentId
    ? db
        .prepare("SELECT id FROM ascent_photos WHERE ascent_id=? AND state='deleting' LIMIT 100")
        .bind(ascentId)
    : db.prepare("SELECT id FROM ascent_photos WHERE expires_at=0 AND state='deleting' LIMIT 1000")
  ).all<{ id: string }>()
  const ids = rows.results.map((row) => row.id)
  if (!ids.length) return
  await env.ASCENT_PHOTOS.delete(ids.map(photoKey))
  await db
    .prepare(
      "DELETE FROM ascent_photos WHERE state='deleting' AND id IN (SELECT value FROM json_each(?))"
    )
    .bind(JSON.stringify(ids))
    .run()
}
