/**
 * ID 生成相關工具函數
 */

/**
 * 使用 crypto 生成唯一 ID
 */
export function generateId(): string {
  const array = new Uint8Array(16)
  crypto.getRandomValues(array)
  return Array.from(array)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/**
 * 生成簡短的隨機 ID
 * @param length ID 長度
 */
export function generateShortId(length = 8): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  let result = ''

  for (let i = 0; i < length; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length))
  }

  return result
}

/**
 * 從文字生成 slug
 */
export function generateSlug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[\s\W-]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** 同一次操作的所有傳送共用此識別碼。時間只用來限制舊操作重送，不作身分或確認憑證。 */
export function generateOperationId(): string {
  return `nc1_${Date.now()}_${generateShortId(24)}`
}

/** 舊版無時間資訊回傳 undefined，保留前綴但格式錯誤回傳 null。 */
export function operationIssuedAt(requestId: string): number | null | undefined {
  if (!requestId.startsWith('nc1_')) return undefined
  const match = /^nc1_(\d{13})_[a-zA-Z0-9]{24}$/.exec(requestId)
  return match ? Number(match[1]) : null
}

// 保留原有 AI 請求介面，讓其他模組也能使用同一格式。
export const generateAIRequestId = generateOperationId
export const aiRequestIssuedAt = operationIssuedAt
