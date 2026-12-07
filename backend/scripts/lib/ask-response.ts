/** `/api/v1/ai/ask` 回 `{ success, data: {...} }`；舊格式直接回欄位。兩者都取出內層資料 */
export function unwrapAskResponse(body: unknown): Record<string, unknown> {
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>
    if ('success' in b && b.data && typeof b.data === 'object') return b.data as Record<string, unknown>
    return b
  }
  return {}
}
