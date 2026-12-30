import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installPlugin } from '../../services/agent/plugins/loader'
import type { Env } from '../../types'
import { adminAiSkillsRoutes } from '../admin-ai-skills'
import { localD1 } from './local-d1'

const secret = crypto.randomUUID()
const path = 'skills/coaching/SKILL.md'
const privatePath = 'skills/personal/alice/coaching/SKILL.md'
const files = new Map<string, string>()
const storage = {
  get: vi.fn(async (key: string) => (files.has(key) ? { text: async () => files.get(key) } : null)),
  put: vi.fn(async (key: string, value: string) => files.set(key, value)),
  delete: vi.fn(async (key: string) => files.delete(key)),
}
let db: DatabaseSync

beforeEach(() => {
  files.set(path, 'ORG_MD')
  files.set(privatePath, 'PRIVATE_MD')
  db = new DatabaseSync(':memory:')
  db.exec(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'))
  // 刻意先建立個人技能，再建立同名受管技能，避免順序掩蓋只按 slug 查詢的問題。
  db.exec(`
    INSERT INTO users(id,username,email,role) VALUES ('admin','admin','admin@example.invalid','admin');
    INSERT INTO skill(id,scope,owner_id,slug,latest_version_id) VALUES
      ('personal','personal','alice','coaching','pv'), ('moved','org','alice','legacy','mv'),
      ('managed','org',NULL,'coaching','ov');
    INSERT INTO skill_version(id,skill_id,version_number,name,description,body,content_hash,status) VALUES
      ('pv','personal',1,'PRIVATE_NAME','PRIVATE_DESCRIPTION','PRIVATE_BODY','p','published'),
      ('mv','moved',1,'PRIVATE_LEGACY','PRIVATE_DESCRIPTION','PRIVATE_BODY','m','published'),
      ('ov','managed',1,'managed','ORG_DESCRIPTION','ORG_BODY','o','published');
    INSERT INTO skill_binding(id,subject_type,subject_id,skill_id) VALUES
      ('pb','user','alice','personal'), ('ob','agent','default','managed');
    INSERT INTO skill_invocation(id,version_id,session_id,outcome) VALUES
      ('pi','pv','PRIVATE_SESSION','used'), ('oi','ov','managed-session','used');
  `)
})
afterEach(() => {
  db.close()
  files.clear()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

async function call(endpoint: string, method = 'GET', body?: unknown) {
  const token = await new SignJWT({ sub: 'admin', role: 'admin' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('test')
    .sign(new TextEncoder().encode(secret))
  return adminAiSkillsRoutes.request(
    '/skills' + endpoint,
    {
      method,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    {
      DB: localD1(db),
      AGENT_STORAGE: storage,
      JWT_SECRET: secret,
      JWT_ISSUER: 'test',
    } as unknown as Env
  )
}

function personalRows() {
  return db
    .prepare(`SELECT s.*, v.*, b.* FROM skill s JOIN skill_version v ON v.skill_id = s.id
    LEFT JOIN skill_binding b ON b.skill_id = s.id WHERE s.owner_id IS NOT NULL ORDER BY s.id`)
    .all()
}

describe('後台不讀寫個人技能或誤用同名組織檔案', () => {
  it('清單只列受管技能，不沿用誤指個人版本的 latest_version_id', async () => {
    db.exec("UPDATE skill SET latest_version_id='pv' WHERE id='managed'")
    const res = await call('')
    const result = await res.json()
    expect(result.data.map((row: { id: string }) => row.id)).toEqual(['managed'])
    expect(JSON.stringify(result)).not.toContain('PRIVATE')
  })

  it.each([
    ['/personal', 'GET', undefined],
    ['/moved', 'GET', undefined],
    ['/personal/export', 'GET', undefined],
    ['/personal/invocations', 'GET', undefined],
    ['/personal', 'PUT', { scope: 'team', display_name: 'changed' }],
    ['/personal/versions', 'POST', { description: 'changed', skill_md: 'changed' }],
    ['/personal/versions/pv/status', 'PUT', { status: 'deprecated' }],
    ['/personal/binding', 'PUT', { enabled: 0, subject_type: 'user', subject_id: 'alice' }],
    ['/personal', 'DELETE', undefined],
  ] as const)('%s %s 不應觸及任何個人內容或共用檔案', async (endpoint, method, body) => {
    const before = personalRows()
    const res = await call(endpoint, method, body)
    expect(res.status).toBe(404)
    expect(await res.text()).not.toContain('PRIVATE')
    expect(personalRows()).toEqual(before)
    expect(storage.get).not.toHaveBeenCalled()
    expect(storage.put).not.toHaveBeenCalled()
    expect(storage.delete).not.toHaveBeenCalled()
    expect(files.get(path)).toBe('ORG_MD')
    expect(files.get(privatePath)).toBe('PRIVATE_MD')
  })

  it('不允許由管理介面建立沒有擁有者的個人技能，或將受管技能改為個人技能', async () => {
    const created = await call('', 'POST', {
      scope: 'personal',
      slug: 'fake',
      description: 'private',
      skill_md: 'private',
    })
    expect(created.status).toBe(400)
    expect((await call('/managed', 'PUT', { scope: 'personal' })).status).toBe(400)
    expect(db.prepare("SELECT scope FROM skill WHERE id='managed'").get()).toEqual({ scope: 'org' })
    expect(storage.put).not.toHaveBeenCalled()
  })

  it('初始化內建技能只更新內建版本及其參考檔', async () => {
    db.exec("UPDATE skill SET source='builtin' WHERE id='managed'")
    const before = personalRows()
    expect((await call('/seed-r2', 'POST')).status).toBe(200)
    expect(personalRows()).toEqual(before)
    expect(db.prepare("SELECT 1 FROM skill_file WHERE version_id='pv'").get()).toBeUndefined()
    expect(db.prepare("SELECT 1 FROM skill_file WHERE version_id='ov'").get()).toBeDefined()
    expect(files.get(privatePath)).toBe('PRIVATE_MD')
  })

  it('內建技能的 latest_version_id 指向個人版本時不寫入該版本', async () => {
    db.exec("UPDATE skill SET source='builtin', latest_version_id='pv' WHERE id='managed'")
    const before = personalRows()
    expect((await call('/seed-r2', 'POST')).status).toBe(200)
    expect(personalRows()).toEqual(before)
    expect(db.prepare("SELECT 1 FROM skill_file WHERE version_id='pv'").get()).toBeUndefined()
  })

  it('匯入不覆蓋已被錯誤改為 org 的個人技能', async () => {
    const before = personalRows()
    const content = '---\nname: legacy\ndescription: managed\n---\ncontent'
    const result = await call('/import', 'POST', { content })
    expect(storage.put).not.toHaveBeenCalled()
    expect(result.status).toBe(409)
    expect(personalRows()).toEqual(before)
  })

  it('外部種子不替換已被錯誤改為 org 的同名個人技能', async () => {
    db.exec("UPDATE skill SET slug='docx' WHERE id='moved'")
    const before = personalRows()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.endsWith('/SKILL.md')
          ? new Response('---\nname: demo\ndescription: managed\n---\ncontent')
          : Response.json([])
      )
    )
    expect((await call('/seed-anthropic', 'POST')).status).toBe(200)
    expect(personalRows()).toEqual(before)
    expect(files.has('skills/docx/SKILL.md')).toBe(false)
    expect(files.has('skills/pdf/SKILL.md')).toBe(true)
  })

  it('受管技能的讀寫、釘選、匯出及刪除仍正常，個人內容保持完整', async () => {
    const before = personalRows()
    expect((await (await call('/managed')).json()).data.skill_md).toBe('ORG_MD')
    expect(await (await call('/managed/export')).text()).toBe('ORG_MD')
    expect((await (await call('/managed/invocations')).json()).data.invocations).toHaveLength(1)
    expect((await call('/managed', 'PUT', { display_name: 'renamed' })).status).toBe(200)
    expect(
      (await call('/managed/versions', 'POST', { description: 'new', skill_md: 'new' })).status
    ).toBe(201)
    expect(files.get(path)).toBe('new')
    expect((await call('/managed/binding', 'PUT', { pinned_version_id: 'ov' })).status).toBe(200)
    expect((await call('/managed/versions/ov/status', 'PUT', { status: 'published' })).status).toBe(
      200
    )
    expect((await call('/managed', 'DELETE')).status).toBe(200)
    expect(files.has(path)).toBe(false)
    expect(files.get(privatePath)).toBe('PRIVATE_MD')
    expect(personalRows()).toEqual(before)
  })
})

it('安裝外掛只連結新建的組織技能，跳過同名受管技能及留有擁有者的舊資料', async () => {
  db.exec(`INSERT INTO plugin_version(id,plugin_id,name,semver,manifest) VALUES('v1','p','test','1.0.0','{}');
    INSERT INTO skill(id,scope,owner_id,slug) VALUES ('private-only','personal','alice','indoor')`)
  const before = personalRows()
  const installed = await installPlugin(localD1(db), storage, 'v1', {
    name: 'test',
    skills: ['indoor', 'coaching', 'legacy'].map((name) => ({
      name,
      description: 'Demo',
      content: 'NEW_MEMBER_SKILL',
    })),
  })
  expect(installed.skills).toBe(1)
  expect(
    db
      .prepare(`SELECT s.scope,s.slug,s.owner_id,s.source FROM skill s
      JOIN enablement e ON e.component_id=s.id WHERE e.source_plugin_id='v1'`)
      .all()
  ).toEqual([{ scope: 'org', slug: 'indoor', owner_id: null, source: 'plugin' }])
  expect(db.prepare("SELECT latest_version_id FROM skill WHERE id='private-only'").get()).toEqual({
    latest_version_id: null,
  })
  expect(files.get(path)).toBe('ORG_MD')
  expect(files.get(privatePath)).toBe('PRIVATE_MD')
  expect(files.get('skills/indoor/SKILL.md')).toBe('NEW_MEMBER_SKILL')
  expect(personalRows()).toEqual(before)
})
