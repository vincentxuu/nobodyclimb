import type { SkillContextTrace } from '../types'
import type { SkillContent } from './types'

// 舊個人技能存放在 skills/personal/{owner}/{slug}/…，共用技能不應讀寫這個目錄。
// 保留同名受管技能自身的 SKILL.md 與 references/{file}。
export function managedSkillKey(slug: string, file = 'SKILL.md') {
  const segments = file.split('/')
  if (
    !slug ||
    /[/\\]/.test(slug) ||
    slug === '.' ||
    slug === '..' ||
    segments.some((part) => !part || part === '.' || part === '..' || part.includes('\\')) ||
    (slug === 'personal' && segments.length > 2)
  )
    throw new Error('Invalid managed skill file')
  return `skills/${slug}/${file}`
}

export async function loadSkillContent(
  storage: R2Bucket,
  skillSlug: string
): Promise<SkillContent | null> {
  const key = managedSkillKey(skillSlug)
  const obj = await storage.get(key)
  if (!obj) return null

  const text = await obj.text()
  return parseSkillMd(text)
}

export function parseSkillMd(raw: string): SkillContent {
  const fmMatch = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/)
  if (!fmMatch) {
    return { frontmatter: {}, body: raw }
  }

  const frontmatter: Record<string, unknown> = {}
  let currentKey: string | null = null
  let currentList: string[] | null = null

  for (const line of fmMatch[1].split('\n')) {
    const listItem = line.match(/^\s+-\s+(.+)/)
    if (listItem && currentKey) {
      if (!currentList) currentList = []
      currentList.push(listItem[1].trim())
      frontmatter[currentKey] = currentList
      continue
    }

    if (currentList) {
      currentList = null
      currentKey = null
    }

    const kv = line.match(/^(\w[\w-]*)\s*:\s*(.*)/)
    if (kv) {
      currentKey = kv[1]
      const val = kv[2].trim()
      if (val === '' || val === '|') {
        // list or multiline follows
      } else if (val === 'true') frontmatter[currentKey] = true
      else if (val === 'false') frontmatter[currentKey] = false
      else if (/^\d+$/.test(val)) frontmatter[currentKey] = parseInt(val, 10)
      else frontmatter[currentKey] = val.replace(/^["']|["']$/g, '')
    }
  }

  return { frontmatter, body: fmMatch[2].trim() }
}

export function serializeSkillMd(frontmatter: Record<string, unknown>, body: string): string {
  const lines: string[] = ['---']
  for (const [key, value] of Object.entries(frontmatter)) {
    if (Array.isArray(value)) {
      lines.push(`${key}:`)
      for (const item of value) {
        lines.push(`  - ${item}`)
      }
    } else if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      lines.push(`${key}: ${value}`)
    }
  }
  lines.push('---')
  lines.push('')
  lines.push(body)
  return lines.join('\n')
}

export async function saveSkillContent(
  storage: R2Bucket,
  skillSlug: string,
  content: string
): Promise<void> {
  const key = managedSkillKey(skillSlug)
  await storage.put(key, content, {
    httpMetadata: { contentType: 'text/markdown' },
  })
}

// ---------------------------------------------------------------------------
// Reference resolution (@reference directives)
// ---------------------------------------------------------------------------

export function extractReferences(body: string): string[] {
  const refs: string[] = []
  const regex = /@reference\(([^)]+)\)/g
  let match
  while ((match = regex.exec(body)) !== null) {
    refs.push(match[1].trim())
  }
  return refs
}

// 推論供應商的 tokenizer 不同。使用 UTF-8 位元組下限補足既有估算漏算的空白及非 ASCII 字元。
export const SKILL_BODY_BUDGET = 1500
export const SKILL_SECTION_BUDGET = 3000
export function skillPromptCost(text: string): number {
  if (text.length > SKILL_SECTION_BUDGET * 3) return Infinity
  return Math.max(estimateTokenCount(text), Math.ceil(new TextEncoder().encode(text).length / 3))
}

export async function resolveReferences(
  storage: R2Bucket,
  skillSlug: string,
  body: string
): Promise<string | null> {
  // 只處理原文的指令。直接串接，避免替換符號或檔案內的指令再次展開。
  let result = ''
  let start = 0
  const append = (part: string) => {
    if (result.length + part.length > SKILL_BODY_BUDGET * 3) return false
    result += part
    return skillPromptCost(result) <= SKILL_BODY_BUDGET
  }
  for (const match of body.matchAll(/@reference\(([^)]+)\)/g)) {
    if (!append(body.slice(start, match.index))) return null
    const refPath = match[1].trim()
    const obj = await storage.get(managedSkillKey(skillSlug, refPath))
    if (obj && obj.size > SKILL_BODY_BUDGET * 3) return null
    if (!append(obj ? await obj.text() : `[Reference not found: ${refPath}]`)) return null
    start = match.index + match[0].length
  }
  return append(body.slice(start)) ? result : null
}

export async function readSkillBody(
  storage: R2Bucket,
  slug: string,
  inline?: string | null
): Promise<{ body: string } | { reason: 'missing' | 'body_limit' | 'unavailable' }> {
  try {
    const raw = inline || (await loadSkillContent(storage, slug))?.body
    if (!raw) return { reason: 'missing' }
    const body = await resolveReferences(storage, slug, raw)
    if (body === null) return { reason: 'body_limit' }
    return body ? { body } : { reason: 'missing' }
  } catch {
    return { reason: 'unavailable' }
  }
}

export async function prepareDirectSkill(storage: R2Bucket, slug: string, builtin: string) {
  const result = await readSkillBody(storage, slug)
  const prompt = 'body' in result ? result.body : builtin
  const trace: SkillContextTrace = {
    estimated_tokens: Math.max(
      estimateTokenCount(prompt),
      Math.ceil(new TextEncoder().encode(prompt).length / 3)
    ),
    entries: [
      'body' in result
        ? { index: 0, mode: 'body' }
        : { index: 0, mode: 'builtin', reason: result.reason },
    ],
  }
  return { prompt, trace }
}

// ---------------------------------------------------------------------------
// Hashing & estimation
// ---------------------------------------------------------------------------

export function computeContentHash(content: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < content.length; i++) {
    h ^= content.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16).padStart(8, '0')
}

export function estimateTokenCount(text: string): number {
  let cjk = 0
  let ascii = 0
  for (const ch of text) {
    if (ch.charCodeAt(0) > 0x2e80) cjk++
    else if (ch.charCodeAt(0) > 0x20) ascii++
  }
  return Math.ceil(cjk * 0.7 + ascii / 4)
}
