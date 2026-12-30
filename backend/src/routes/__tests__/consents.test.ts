import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readSharedAscent, resolveShare, type ShareRequest } from '../../repositories/consents'
import { grantResourceShare } from '../../services/domain/consents'
import type { Env } from '../../types'
import { consentRoutes } from '../consents'
import { localD1 } from './local-d1'

const migration = readFileSync(
  new URL('../../../migrations/0091_consent_records.sql', import.meta.url),
  'utf8'
)
const operationMigration = readFileSync(
  new URL('../../../migrations/0099_consent_share_operations.sql', import.meta.url),
  'utf8'
)
const secret = crypto.randomUUID()
let sqlite: DatabaseSync
let db: D1Database
beforeEach(() => {
  sqlite = new DatabaseSync(':memory:')
  sqlite.exec(
    "PRAGMA foreign_keys=ON;CREATE TABLE users(id TEXT PRIMARY KEY,is_active INTEGER DEFAULT 1,last_active_at TEXT);INSERT INTO users(id) VALUES('alice'),('bob'),('carol');"
  )
  sqlite.exec(`CREATE TABLE user_route_ascents(
    id TEXT PRIMARY KEY, user_id TEXT, ascent_type TEXT, attempts_count INTEGER, notes TEXT
  );
  INSERT INTO user_route_ascents VALUES ('trip-a','alice','flash',1,'private'),('foreign','carol','attempt',2,'hidden');`)
  sqlite.exec(migration)
  sqlite.exec(operationMigration)
  db = localD1(sqlite)
})
afterEach(() => sqlite.close())
async function call(path = '/', body?: unknown, user = 'alice', expected = user) {
  const jwt = await new SignJWT({ sub: user })
    .setIssuer('test')
    .setProtectedHeader({ alg: 'HS256' })
    .sign(new TextEncoder().encode(secret))
  const response = await consentRoutes.request(
    path + (expected ? '?expected_user_id=' + expected : ''),
    {
      method: path.startsWith('/shares/') ? 'DELETE' : body ? 'PUT' : 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: user ? 'Bearer ' + jwt : '' },
      body: JSON.stringify(body),
    },
    { DB: db, JWT_SECRET: secret, JWT_ISSUER: 'test' } as Env
  )
  expect(response.headers.get('cache-control')).toContain('no-store')
  const json = await response.json()
  expect(json.success).toBe(response.ok)
  return { status: response.status, data: json.data }
}
const grant = { granted: true, revision: 0 }
const ptGrant = { ...grant, pt_resources: ['pain_log', 'ascent'] }
const withdraw = { granted: false, revision: 1 }
const trip: ShareRequest = {
  operationId: 'trip-1',
  owner: 'alice',
  recipient: 'bob',
  scope: 'location',
  resourceType: 'trip',
  resourceId: 'trip-a',
  revision: 1,
  expiresAt: '2099-01-01T00:00:00.000Z',
}

describe('同意中心', () => {
  it('新資料庫和升級的結構一致，預設不勾選且讀取不寫同意', async () => {
    const schema = readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8')
    expect(schema).toContain(migration)
    expect(schema).toContain(operationMigration)
    sqlite.exec(migration)
    sqlite.exec(operationMigration)
    expect((await call()).data).toEqual({
      consents: ['health', 'pt', 'location', 'reflection'].map((scope) => ({
        scope,
        revision: 0,
        ...(scope === 'pt' ? { pt_resources: [] } : {}),
        granted: false,
        updated_at: null,
      })),
      shares: [],
    })
    expect(sqlite.prepare('SELECT * FROM consent_records').all()).toHaveLength(0)
  })
  it('拒絕未登入、切換帳號、偽造擁有者及不明範圍', async () => {
    expect((await call('/', undefined, '')).status).toBe(401)
    expect((await call('/pt', ptGrant, 'bob', 'alice')).status).toBe(403)
    expect((await call('/pt', ptGrant, 'alice', '')).status).toBe(400)
    expect((await call('/pt', { ...grant, user_id: 'bob' })).status).toBe(400)
    expect((await call('/unknown', grant)).status).toBe(400)
    expect((await call('/pt', { ...grant, granted: 'false' })).status).toBe(400)
    expect(sqlite.prepare('SELECT * FROM consent_records').all()).toHaveLength(0)
  })
  it('同版本只接受一次，舊分頁不得在撤回後重開', async () => {
    const results = await Promise.all([call('/pt', ptGrant), call('/pt', ptGrant)])
    expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    expect((await call()).data.consents.map((r: { granted: boolean }) => r.granted)).toEqual([
      false,
      true,
      false,
      false,
    ])
    expect((await call('/', undefined, 'bob')).data.consents[1].granted).toBe(false)
    expect((await call('/pt', withdraw)).data).toMatchObject({ revision: 2, granted: false })
    expect((await call('/pt', ptGrant)).status).toBe(409)
  })
  it('同意狀態未改變不產生新版本，也不能讓有效分享失效', async () => {
    await call('/location', grant)
    const link = await grantResourceShare(db, trip)
    expect((await call('/location', { granted: true, revision: 1 })).status).toBe(409)
    expect(await resolveShare(db, link!.id, 'bob')).toBeTruthy()
    expect(sqlite.prepare('SELECT * FROM consent_records').all()).toHaveLength(1)
  })
  it('心理反思需獨立同意，不能以位置同意跨用或將資料給自己', async () => {
    await call('/location', grant)
    const reflection: ShareRequest = { ...trip, scope: 'reflection', resourceType: 'reflection' }
    expect(await grantResourceShare(db, reflection)).toBeNull()
    expect(await grantResourceShare(db, { ...reflection, scope: 'location' })).toBeNull()
    await call('/reflection', grant)
    expect(await grantResourceShare(db, { ...reflection, recipient: 'alice' })).toBeNull()
    const link = await grantResourceShare(db, reflection)
    expect(await resolveShare(db, link!.id, 'bob')).toBeTruthy()
    sqlite.prepare("DELETE FROM users WHERE id='bob'").run()
    expect(await resolveShare(db, link!.id, 'bob')).toBeNull()
  })
  it('舊分享在撤回後立即失效，重新同意也不復活', async () => {
    expect(await grantResourceShare(db, trip)).toBeNull()
    await call('/location', grant)
    const link = await grantResourceShare(db, trip)
    expect(link).toBeTruthy()
    const id = link!.id
    expect(await resolveShare(db, id, 'bob')).toMatchObject({ resource_id: 'trip-a' })
    expect(await resolveShare(db, id, 'carol')).toBeNull()
    expect((await call()).data.shares).toHaveLength(1)
    expect((await call('/', undefined, 'bob')).data.shares).toHaveLength(0)
    await call('/location', withdraw)
    expect(await resolveShare(db, id, 'bob')).toBeNull()
    await call('/location', { ...grant, revision: 2 })
    expect(await resolveShare(db, id, 'bob')).toBeNull()
    expect(await grantResourceShare(db, trip)).toBeNull()
    expect((await call()).data.shares).toEqual([])
    expect(await grantResourceShare(db, { ...trip, revision: 3 })).toBeNull()
    const next = { ...trip, operationId: 'after-renewal' }
    expect(await grantResourceShare(db, next)).toBeNull()
    expect(await grantResourceShare(db, { ...next, revision: 3 })).toBeTruthy()
  })
  it('健康內容需兩項同意，撤回健康不影響單獨分享的攀登紀錄', async () => {
    const log: ShareRequest = { ...trip, scope: 'pt', resourceType: 'pain_log', healthRevision: 1 }
    await call('/pt', ptGrant)
    expect(await grantResourceShare(db, log)).toBeNull()
    await call('/health', grant)
    expect(await grantResourceShare(db, { ...log, healthRevision: undefined })).toBeNull()
    const pain = await grantResourceShare(db, log)
    const ascent = await grantResourceShare(db, {
      ...trip,
      operationId: 'ascent-1',
      scope: 'pt',
      resourceType: 'ascent',
    })
    expect(await resolveShare(db, pain!.id, 'bob')).toBeTruthy()
    expect(await grantResourceShare(db, log)).toEqual(pain)
    await call('/health', withdraw)
    expect(await grantResourceShare(db, log)).toBeNull()
    await call('/health', { ...grant, revision: 2 })
    expect(await resolveShare(db, pain!.id, 'bob')).toBeNull()
    expect(await grantResourceShare(db, log)).toBeNull()
    expect(await grantResourceShare(db, { ...log, healthRevision: 3 })).toBeNull()
    const next = { ...log, operationId: 'health-renewed' }
    expect(await grantResourceShare(db, next)).toBeNull()
    expect(await grantResourceShare(db, { ...next, healthRevision: 3 })).toBeTruthy()
    expect(await resolveShare(db, ascent!.id, 'bob')).toBeTruthy()
  })
  it('分享需有效期限且單筆撤銷限定本人', async () => {
    await call('/location', grant)
    for (const expiresAt of ['', '2000-01-01T00:00:00.000Z', '2099-01-01'])
      expect(await grantResourceShare(db, { ...trip, expiresAt })).toBeNull()
    const link = await grantResourceShare(db, trip)
    const id = link!.id
    expect((await call('/shares/' + id, undefined, 'bob')).status).toBe(404)
    expect((await call('/shares/' + id)).status).toBe(200)
    expect(await resolveShare(db, id, 'bob')).toBeNull()
    expect(await grantResourceShare(db, trip)).toBeNull()
    const next = { ...trip, operationId: 'expire-soon' }
    const other = await grantResourceShare(db, next)
    const expired = { ...next, expiresAt: '2000-01-01T00:00:00.000Z' }
    sqlite
      .prepare('UPDATE consent_shares SET expires_at=? WHERE id=?')
      .run(expired.expiresAt, other!.id)
    expect(await resolveShare(db, other!.id, 'bob')).toBeNull()
    expect(await grantResourceShare(db, expired)).toBeNull()
    expect(await grantResourceShare(db, next)).toBeNull()
    expect((await call()).data.shares).toEqual([])
  })
})

describe('分享操作重送', () => {
  it.each([
    '',
    '  ',
    ' trip-1',
    'trip-1\n',
    undefined,
  ])('拒絕缺漏或前後帶空白的操作 ID %s', async (operationId) => {
    await call('/location', grant)
    expect(await grantResourceShare(db, { ...trip, operationId } as ShareRequest)).toBeNull()
    expect((await call()).data.shares).toEqual([])
  })
  it('並行及稍後重送只建立一筆，不同操作可以分別撤銷', async () => {
    await call('/location', grant)
    const [first, retry] = await Promise.all([
      grantResourceShare(db, trip),
      grantResourceShare(db, trip),
    ])
    expect(first).toBeTruthy()
    expect(retry).toEqual(first)
    const writes = () => sqlite.prepare('SELECT total_changes() AS n').get()
    const previous = writes()
    expect(await grantResourceShare(db, { ...trip })).toEqual(first)
    expect(writes()).toEqual(previous)
    const other = { ...trip, operationId: 'trip-2' }
    const second = await grantResourceShare(db, other)
    expect(second!.id).not.toBe(first!.id)
    expect(sqlite.prepare('SELECT count(*) n FROM consent_shares').get()).toEqual({ n: 2 })
    expect((await call('/shares/' + first!.id)).status).toBe(200)
    expect(await grantResourceShare(db, trip)).toBeNull()
    expect(await grantResourceShare(db, other)).toEqual(second)
    expect((await call()).data.shares).toEqual([
      {
        id: second!.id,
        recipient_id: 'bob',
        resource_type: 'trip',
        scope: 'location',
        expires_at: trip.expiresAt,
      },
    ])
  })
  it('同一操作同時送往不同收件人時，只能為其中一人建立分享', async () => {
    await call('/location', grant)
    const recipients = ['bob', 'carol']
    const results = await Promise.all(
      recipients.map((recipient) => grantResourceShare(db, { ...trip, recipient }))
    )
    expect(results.filter(Boolean)).toHaveLength(1)
    const winner = results.findIndex(Boolean)
    const id = results[winner]!.id
    expect(await resolveShare(db, id, recipients[winner])).toBeTruthy()
    expect(await resolveShare(db, id, recipients[1 - winner])).toBeNull()
    expect((await call()).data.shares).toHaveLength(1)
  })
  it('重送不能更換收件人、內容、授權類別或期限', async () => {
    await call('/location', grant)
    await call('/reflection', grant)
    const first = await grantResourceShare(db, trip)
    for (const changed of [
      { recipient: 'carol' },
      { resourceId: 'trip-b' },
      { scope: 'reflection', resourceType: 'reflection' },
      { expiresAt: '2099-06-01T00:00:00.000Z' },
    ] as const) {
      expect(await grantResourceShare(db, { ...trip, ...changed })).toBeNull()
    }
    expect(await grantResourceShare(db, trip)).toEqual(first)
    expect((await call()).data.shares).toHaveLength(1)
  })
  it('各帳號獨立驗證同一操作 ID，不能借用他人的同意或連結', async () => {
    await call('/location', grant)
    const first = await grantResourceShare(db, trip)
    const other = { ...trip, owner: 'carol' }
    expect(await grantResourceShare(db, other)).toBeNull()
    await call('/location', grant, 'carol')
    const second = await grantResourceShare(db, other)
    expect(second!.id).not.toBe(first!.id)
    expect(await grantResourceShare(db, other)).toEqual(second)
    expect(await grantResourceShare(db, trip)).toEqual(first)
    expect(await resolveShare(db, second!.id, 'bob')).toMatchObject({ user_id: 'carol' })
    expect(await resolveShare(db, first!.id, 'bob')).toMatchObject({ user_id: 'alice' })
  })
  it('接收人刪帳後即使以相同 ID 重建帳號也不能重新核發', async () => {
    await call('/location', grant)
    expect(await grantResourceShare(db, trip)).toBeTruthy()
    sqlite.exec("DELETE FROM users WHERE id='bob'; INSERT INTO users(id) VALUES ('bob')")
    expect(await grantResourceShare(db, trip)).toBeNull()
    expect(await grantResourceShare(db, { ...trip, recipient: 'carol' })).toBeNull()
    expect((await call()).data.shares).toEqual([])
    sqlite.exec("DELETE FROM users WHERE id='alice'")
    expect(sqlite.prepare('SELECT * FROM consent_share_operations').all()).toEqual([])
  })
  it('操作寫入失敗會一併回滾分享', async () => {
    await call('/location', grant)
    sqlite.exec(
      "CREATE TRIGGER fail_op BEFORE INSERT ON consent_share_operations BEGIN SELECT RAISE(ABORT,'fail_op'); END;"
    )
    await expect(grantResourceShare(db, trip)).rejects.toThrow('fail_op')
    expect(sqlite.prepare('SELECT * FROM consent_shares').all()).toEqual([])
    sqlite.exec('DROP TRIGGER fail_op')
    expect(await grantResourceShare(db, trip)).toBeTruthy()
  })
})

describe('分享撤權與停用帳號', () => {
  it.each(['alice', 'bob'])('停用 %s 後分享立即失效，重新啟用不恢復舊連結', async (account) => {
    await call('/location', grant)
    await call('/location', grant, 'carol')
    const link = await grantResourceShare(db, trip)
    const unrelated = await grantResourceShare(db, {
      ...trip,
      owner: 'carol',
      recipient: account === 'alice' ? 'bob' : 'alice',
    })
    expect(await resolveShare(db, link!.id, 'bob')).toBeTruthy()
    sqlite.prepare('UPDATE users SET is_active=0 WHERE id=?').run(account)
    expect(await resolveShare(db, link!.id, 'bob')).toBeNull()
    expect(await grantResourceShare(db, trip)).toBeNull()
    expect(
      await resolveShare(db, unrelated!.id, account === 'alice' ? 'bob' : 'alice')
    ).toBeTruthy()
    sqlite.prepare('UPDATE users SET is_active=1 WHERE id=?').run(account)
    expect(await resolveShare(db, link!.id, 'bob')).toBeNull()
    expect((await call()).data.shares).toEqual([])
    expect(await grantResourceShare(db, trip)).toBeNull()
    const fresh = await grantResourceShare(db, { ...trip, operationId: 'after-reactivation' })
    expect(fresh!.id).not.toBe(link!.id)
    expect(await resolveShare(db, fresh!.id, 'bob')).toBeTruthy()
  })
  it('未登入、已停用或已刪除的帳號不能以舊身分讀寫同意中心', async () => {
    await call('/location', grant)
    const link = await grantResourceShare(db, trip)
    for (const user of ['', 'alice', 'missing']) {
      if (user === 'alice') sqlite.exec("UPDATE users SET is_active=0 WHERE id='alice'")
      for (const response of [
        await call('/', undefined, user),
        await call('/health', grant, user),
        await call('/shares/' + link!.id, undefined, user),
      ]) {
        expect(response.status).toBe(user ? 403 : 401)
        expect(response.data).toBeUndefined()
      }
    }
    expect(sqlite.prepare('SELECT count(*) n FROM consent_records').get()).toEqual({ n: 1 })
  })
  it('停用或不存在的接收帳號無法建立新分享', async () => {
    await call('/location', grant)
    sqlite.exec("UPDATE users SET is_active=0 WHERE id='bob'")
    expect(await grantResourceShare(db, trip)).toBeNull()
    expect(await grantResourceShare(db, { ...trip, recipient: 'missing' })).toBeNull()
    expect(sqlite.prepare('SELECT count(*) n FROM consent_shares').get()).toEqual({ n: 0 })
  })
})

describe('PT 資料類別逐項決定', () => {
  it('不得使用空白、重複、越界類別或舊版一鍵同意', async () => {
    for (const resources of [
      undefined,
      [],
      ['pain_log', 'pain_log'],
      ['trip'],
      ['reflection'],
      ['all'],
    ]) {
      expect((await call('/pt', { ...grant, pt_resources: resources })).status).toBe(400)
    }
    expect((await call('/health', ptGrant)).status).toBe(400)
    expect((await call('/pt', { ...ptGrant, granted: false })).status).toBe(400)
    expect(sqlite.prepare('SELECT * FROM consent_records').all()).toEqual([])
  })
  it('順序不改變授權，異動時只撤銷取消勾選的項目，重新勾選不復活，舊版本不得新發分享', async () => {
    await call('/health', grant)
    expect((await call('/pt', ptGrant)).data).toMatchObject({
      revision: 1,
      pt_resources: ['pain_log', 'ascent'],
    })
    const pain: ShareRequest = { ...trip, scope: 'pt', resourceType: 'pain_log', healthRevision: 1 }
    const ascent: ShareRequest = {
      ...trip,
      operationId: 'ascent-1',
      scope: 'pt',
      resourceType: 'ascent',
    }
    expect(await grantResourceShare(db, { ...pain, resourceType: 'injury_summary' })).toBeNull()
    expect(await grantResourceShare(db, { ...pain, resourceType: 'rehab_log' })).toBeNull()
    const a = await grantResourceShare(db, ascent)
    const b = await grantResourceShare(db, pain)
    expect(a).toBeTruthy()
    expect(b).toBeTruthy()
    expect(
      (await call('/pt', { ...grant, revision: 1, pt_resources: ['ascent', 'pain_log'] })).status
    ).toBe(409)
    expect((await call('/pt', { ...grant, revision: 1, pt_resources: ['ascent'] })).status).toBe(
      200
    )
    expect((await call('/pt', { ...ptGrant, revision: 1 })).status).toBe(409)
    expect((await call()).data.shares.map((v: { id: string }) => v.id)).toEqual([a!.id])
    expect(
      sqlite.prepare('SELECT id FROM consent_shares WHERE revoked_at IS NOT NULL').all()
    ).toEqual([{ id: b!.id }])
    expect(await resolveShare(db, b!.id, 'bob')).toBeNull()
    expect(await grantResourceShare(db, ascent)).toBeNull()
    expect((await call('/pt', { ...ptGrant, revision: 2 })).status).toBe(200)
    expect(await resolveShare(db, b!.id, 'bob')).toBeNull()
    expect(await resolveShare(db, a!.id, 'bob')).toBeTruthy()
    expect(await grantResourceShare(db, { ...pain, revision: 3 })).toBeNull()
    expect(
      await grantResourceShare(db, { ...pain, operationId: 'pain-renewed', revision: 3 })
    ).toBeTruthy()
    expect((await call('/pt', { ...withdraw, revision: 3 })).data).toMatchObject({
      granted: false,
      pt_resources: [],
    })
    expect((await call()).data.shares).toEqual([])
    await call('/pt', { ...ptGrant, revision: 4 })
    expect(await resolveShare(db, a!.id, 'bob')).toBeNull()
  })
  it.each([
    'injury_summary',
    'pain_log',
    'rehab_log',
    'ascent',
  ] as const)('僅授權 %s 不會開放其他類別', async (selected) => {
    await call('/health', grant)
    await call('/pt', { ...grant, pt_resources: [selected] })
    for (const resourceType of ['injury_summary', 'pain_log', 'rehab_log', 'ascent'] as const) {
      const link = await grantResourceShare(db, {
        ...trip,
        operationId: resourceType,
        scope: 'pt',
        resourceType,
        ...(resourceType === 'ascent' ? {} : { healthRevision: 1 }),
      })
      expect(!!link).toBe(resourceType === selected)
    }
    expect((await call('/', undefined, 'bob')).data.consents[1].pt_resources).toEqual([])
  })

  const record: ShareRequest = {
    ...trip,
    operationId: 'ascent-1',
    scope: 'pt',
    resourceType: 'ascent',
  }
  it.each(['foreign', 'missing'])('拒絕建立非本人或不存在的攀登紀錄分享 %s', async (resourceId) => {
    await call('/pt', ptGrant)
    expect(await grantResourceShare(db, { ...record, resourceId })).toBeNull()
    expect(sqlite.prepare('SELECT * FROM consent_shares').all()).toHaveLength(0)
  })
  it('只傳回本人同意的攀登摘要，不能用別種分享或他人的連結讀取', async () => {
    await call('/pt', ptGrant)
    await call('/location', grant)
    const link = await grantResourceShare(db, record)
    const location = await grantResourceShare(db, trip)
    expect(await readSharedAscent(db, link!.id, 'bob')).toEqual({
      ascent_type: 'flash',
      attempts_count: 1,
    })
    expect(await readSharedAscent(db, link!.id, 'carol')).toBeNull()
    expect(await readSharedAscent(db, location!.id, 'bob')).toBeNull()
    await call('/pt', withdraw)
    await call('/pt', { ...ptGrant, revision: 2 })
    expect(await readSharedAscent(db, link!.id, 'bob')).toBeNull()
  })
  it.each([
    '刪除後重建',
    '改變內容再改回',
    '更換擁有者再改回',
  ])('%s後舊攀登分享永久失效，不影響其他範圍', async (scenario) => {
    await call('/pt', ptGrant)
    await call('/location', grant)
    const link = await grantResourceShare(db, record)
    const location = await grantResourceShare(db, trip)
    if (scenario === '刪除後重建') {
      sqlite.exec(
        "DELETE FROM user_route_ascents WHERE id='trip-a';INSERT INTO user_route_ascents VALUES('trip-a','alice','flash',1,'new')"
      )
    } else if (scenario === '改變內容再改回') {
      sqlite.exec(
        "UPDATE user_route_ascents SET attempts_count=3 WHERE id='trip-a';UPDATE user_route_ascents SET attempts_count=1 WHERE id='trip-a'"
      )
    } else {
      sqlite.exec(
        "UPDATE user_route_ascents SET user_id='carol' WHERE id='trip-a';UPDATE user_route_ascents SET user_id='alice' WHERE id='trip-a'"
      )
    }
    expect(await resolveShare(db, link!.id, 'bob')).toBeNull()
    expect(await readSharedAscent(db, link!.id, 'bob')).toBeNull()
    expect((await call()).data.shares.map((s: { id: string }) => s.id)).toEqual([location!.id])
    expect(await grantResourceShare(db, record)).toBeNull()
    expect(await grantResourceShare(db, { ...record, operationId: 'ascent-renewed' })).toBeTruthy()
  })
})
