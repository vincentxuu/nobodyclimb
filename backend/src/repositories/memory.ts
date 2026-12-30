import type { D1Database } from '@cloudflare/workers-types'
import type { UserMemory, UserMemorySource } from '@nobodyclimb/types'
import { allowMemory, allowMemoryText, editableMemoryKey } from '../utils/ai-privacy'
import { generateId } from '../utils/id'

type Row = Omit<UserMemory, 'editable'>
const columns =
  'id, user_id, memory_key, memory_type, content, updated_at, revision, source, source_message_id'
const active = 'EXISTS (SELECT 1 FROM users WHERE id = ? AND is_active = 1)'
function present(row: Row): UserMemory {
  return { ...row, editable: editableMemoryKey(row.memory_key) }
}

export async function getUserMemories(userId: string, db: D1Database): Promise<UserMemory[]> {
  const result = await db
    .prepare(`SELECT ${columns} FROM user_ai_memory
    WHERE user_id = ? AND ${active} ORDER BY updated_at DESC`)
    .bind(userId, userId)
    .all<Row>()
  return result.results.map(present)
}

// 來源由已寫入的對話提供。晚完成的舊抽取不得覆蓋較新陳述或手動修正。
export async function upsertMemory(
  userId: string,
  memoryKey: string,
  memoryType: UserMemory['memory_type'],
  content: string,
  db: D1Database,
  origin: { messageId: string; query: string; observedAt: string }
): Promise<void> {
  // 背景抽取可能只傳入一段看似無害的文字，來源整句也要核對。
  if (!allowMemoryText(origin.query) || !allowMemory({ memory_key: memoryKey, content })) return
  await db
    .prepare(`INSERT INTO user_ai_memory
    (id, user_id, memory_key, memory_type, content, updated_at, source_message_id, observed_at)
    SELECT ?, ?, ?, ?, ?, ?, m.id, ?
    FROM chat_messages m JOIN chat_sessions s ON m.session_id = s.id
    WHERE m.id = ? AND s.user_id = ? AND m.role = 'user' AND m.content = ? AND ${active}
      AND NOT EXISTS (SELECT 1 FROM ai_memory_deletions d
        WHERE d.user_id = s.user_id AND d.memory_key = ? AND d.deleted_at >= ?)
    ON CONFLICT (user_id, memory_key) DO UPDATE SET
      memory_type = excluded.memory_type, content = excluded.content,
      updated_at = excluded.updated_at, source_message_id = excluded.source_message_id,
      observed_at = excluded.observed_at, revision = user_ai_memory.revision + 1
    WHERE user_ai_memory.source = 'automatic'
      AND COALESCE(user_ai_memory.observed_at, user_ai_memory.updated_at) < excluded.observed_at`)
    .bind(
      generateId(),
      userId,
      memoryKey,
      memoryType,
      content,
      new Date().toISOString(),
      origin.observedAt,
      origin.messageId,
      userId,
      origin.query,
      userId,
      memoryKey,
      origin.observedAt
    )
    .run()
}

export async function correctMemory(
  userId: string,
  id: string,
  revision: number,
  content: string,
  db: D1Database
) {
  const current = await db
    .prepare('SELECT memory_key FROM user_ai_memory WHERE user_id = ? AND id = ?')
    .bind(userId, id)
    .first<{ memory_key: string }>()
  if (!current) return 'missing'
  if (
    !editableMemoryKey(current.memory_key) ||
    !allowMemory({ memory_key: current.memory_key, content })
  )
    return 'invalid'
  const row = await db
    .prepare(`UPDATE user_ai_memory SET content = ?, revision = revision + 1,
    updated_at = ?, source = 'manual', source_message_id = NULL
    WHERE user_id = ? AND id = ? AND revision = ? AND memory_key = ? AND ${active}
    RETURNING ${columns}`)
    .bind(content, new Date().toISOString(), userId, id, revision, current.memory_key, userId)
    .first<Row>()
  return row ? present(row) : 'stale'
}

export async function deleteMemory(
  userId: string,
  memoryId: string,
  db: D1Database,
  revision?: number
): Promise<boolean> {
  const row = await db
    .prepare(`DELETE FROM user_ai_memory WHERE id = ? AND user_id = ?
    AND revision = COALESCE(?,revision) AND ${active} RETURNING id`)
    .bind(memoryId, userId, revision ?? null, userId)
    .first()
  return !!row
}

export async function getMemoriesSummary(userId: string, db: D1Database): Promise<string | null> {
  const memories = (await getUserMemories(userId, db)).filter(allowMemory)
  if (memories.length === 0) return null
  return memories.map((m) => `${m.memory_key}：${m.content}`).join('\n')
}

// 只在本人要求時取回原始自述，清單不攜帶對話內容。
export async function getMemorySource(
  userId: string,
  id: string,
  revision: number,
  db: D1Database
) {
  const row = await db
    .prepare(`SELECT a.revision, a.user_id, m.id AS message_id, m.content
   FROM user_ai_memory a JOIN chat_messages m ON m.id=a.source_message_id
   JOIN chat_sessions s ON s.id=m.session_id AND s.user_id=a.user_id
   WHERE a.user_id=? AND a.id=? AND m.role='user' AND ${active}`)
    .bind(userId, id, userId)
    .first<UserMemorySource & { revision: number }>()
  if (!row) return null
  if (row.revision !== revision) return 'stale'
  return { user_id: row.user_id, message_id: row.message_id, content: row.content }
}
