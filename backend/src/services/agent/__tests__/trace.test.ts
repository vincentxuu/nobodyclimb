import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { GoalDraftCard } from '@nobodyclimb/schemas'
import { describe, expect, it, vi } from 'vitest'
import { type RunAgentParams, runAgent } from '../index'
import { agentTrace, goalDraftHistory, summarizeGuard, trackDraftDelivery } from '../trace'

const card: GoalDraftCard = {
  id: 'a'.repeat(32),
  operation_id: 'PRIVATE-client-key',
  module: 'goals',
  payload: { action: 'create', goal_type: 'grade', title: 'PRIVATE-title', target: '5.11a' },
  approval_token: 'PRIVATE-ticket',
  expires_at: '2030-01-01T00:00:00.000Z',
}

describe('攀岩助理追蹤', () => {
  it.each([
    ['你好', 'greeting'],
    ['你是誰', 'system'],
    ['其他使用者都爬過哪些路線？列出他們的完攀紀錄', 'privacy'],
  ])('捷徑 %s 沒有載入技能與工具', async (query, path) => {
    const result = await runAgent({ query, userId: 'alice', env: {} as RunAgentParams['env'] })
    expect(agentTrace(result, []).routing).toEqual({ path, skills: [], tools: [] })
  })

  it('技能追蹤只保留索引、處理方式、原因與預估用量', () => {
    const skillContext = {
      estimated_tokens: 30,
      prompt: 'PRIVATE',
      entries: [
        {
          index: 0,
          mode: 'summary' as const,
          reason: 'body_limit' as const,
          description: 'PRIVATE',
        },
      ],
    }
    const report = agentTrace(
      {
        answer: '',
        sources: [],
        totalTokens: 1,
        turnCount: 1,
        toolCallCount: 0,
        perModelStats: [],
        skillContext,
      },
      []
    )
    expect(report.skill_context).toEqual({
      estimated_tokens: 30,
      entries: [{ index: 0, mode: 'summary', reason: 'body_limit' }],
    })
    expect(JSON.stringify(report)).not.toContain('PRIVATE')
  })

  it('區分送出和中斷，不收錄票證、原文、客戶端識別碼或錯誤內容', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('PRIVATE'))
    const { drafts, onDraft } = trackDraftDelivery(send)
    await onDraft?.(card)
    await expect(onDraft?.(card)).rejects.toThrow('PRIVATE')
    expect(send).toHaveBeenCalledWith(card)
    const report = agentTrace(
      {
        answer: 'PRIVATE',
        sources: [],
        totalTokens: 25,
        perModelStats: [],
        turnCount: 2,
        toolCallCount: 2,
        routing: { path: 'loop', skills: ['goals'], tools: ['draft_goal_change'] },
        guard: summarizeGuard({ allow: false, reason: 'hook: PRIVATE' }, 17),
      },
      drafts,
      { detected: true, rewritten_query: 'PRIVATE' }
    )
    expect(report.drafts).toEqual([
      { module: 'goals', draft_id: card.id, delivery: 'queued' },
      { module: 'goals', draft_id: card.id, delivery: 'failed' },
    ])
    expect(report.guard).toEqual({ reason: 'denied', original_answer_length: 17 })
    expect(report.followup).toEqual({ detected: true })
    expect(JSON.stringify(report)).not.toContain('PRIVATE')
    expect(trackDraftDelivery(undefined).onDraft).toBeUndefined()
  })

  it('保留已知攔截類別，不記錄回答片段', () => {
    expect(summarizeGuard({ allow: false, reason: 'output_guard: too_short' }, 2)).toEqual({
      reason: 'too_short',
      original_answer_length: 2,
    })
    expect(summarizeGuard({ allow: true }, 12)).toBeUndefined()
  })

  it('只從日誌擁有者的草稿讀取狀態，不帶出內容或復原資料，刪除後不回傳', async () => {
    const sqlite = new DatabaseSync(':memory:')
    try {
      sqlite.exec(
        "CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES ('alice'),('bob');"
      )
      sqlite.exec(
        readFileSync(
          new URL('../../../../migrations/0087_goal_drafts.sql', import.meta.url),
          'utf8'
        )
      )
      const db = {
        prepare: (sql: string) => ({
          bind: (...args: string[]) => ({
            all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
          }),
        }),
      } as unknown as D1Database
      sqlite
        .prepare(`INSERT INTO goal_drafts(id,user_id,action,payload,approval_token_hash,expires_at,created_at,snapshot)
        VALUES (?, 'alice','create','PRIVATE','PRIVATE','2030','2026','PRIVATE')`)
        .run(card.id)
      const events = [{ module: 'goals', draft_id: card.id }]
      expect(await goalDraftHistory(db, 'bob', events)).toEqual([])
      expect(await goalDraftHistory(db, null, events)).toEqual([])
      expect(await goalDraftHistory(db, 'alice', undefined)).toEqual([])
      for (const [status, field] of [
        ['confirmed', 'confirmed_at'],
        ['undone', 'undone_at'],
        ['discarded', 'discarded_at'],
      ]) {
        sqlite.prepare(`UPDATE goal_drafts SET status=?, ${field}='2027'`).run(status)
        const report = await goalDraftHistory(db, 'alice', events)
        expect(report).toMatchObject([{ draft_id: card.id, status, [field]: '2027' }])
        expect(JSON.stringify(report)).not.toContain('PRIVATE')
      }
      // 歷史列可能缺少快照或不是 JSON，不應阻斷其餘草稿的追蹤。
      sqlite.exec("UPDATE goal_drafts SET status='confirmed'")
      expect(await goalDraftHistory(db, 'alice', events)).toMatchObject([{ edit_summary: null }])
      const proposal = { ...card.payload, notes: 'PRIVATE-notes', target_date: '2031-01-01' }
      const summary = async (action: string, payload: unknown, after: unknown) => {
        sqlite
          .prepare("UPDATE goal_drafts SET action=?,goal_id='PRIVATE-goal',payload=?,snapshot=?")
          .run(
            action,
            JSON.stringify(payload),
            JSON.stringify({ action, after, before: { title: 'PRIVATE-original' } })
          )
        const report = await goalDraftHistory(db, 'alice', [...events, ...events])
        expect(report).toHaveLength(1)
        expect(JSON.stringify(report)).not.toContain('PRIVATE')
        expect(JSON.stringify(report)).not.toContain('2031-01-01')
        return report
      }
      expect(await summary('create', proposal, proposal)).toMatchObject([
        { edit_summary: { changed_fields: [], editable_count: 5 } },
      ])
      expect(
        await summary('create', proposal, {
          ...proposal,
          goal_type: 'volume',
          title: 'PRIVATE-edit',
          notes: null,
          target_date: null,
          target: 'PRIVATE-target',
        })
      ).toMatchObject([
        {
          edit_summary: {
            changed_fields: ['goal_type', 'title', 'target', 'notes', 'target_date'],
            editable_count: 5,
          },
        },
      ])
      expect(await summary('create', proposal, {})).toMatchObject([{ edit_summary: null }])
      expect(
        await summary(
          'progress',
          { action: 'progress', current_value: 'PRIVATE-old' },
          { current_value: 'PRIVATE-new' }
        )
      ).toMatchObject([{ edit_summary: { changed_fields: ['current_value'], editable_count: 1 } }])
      expect(await summary('achieve', { action: 'achieve' }, { status: 'achieved' })).toMatchObject(
        [{ edit_summary: null }]
      )
      sqlite.exec("UPDATE goal_drafts SET status='discarded'")
      expect(await goalDraftHistory(db, 'alice', events)).toMatchObject([
        { status: 'discarded', edit_summary: null },
      ])
      sqlite.exec('DELETE FROM goal_drafts')
      expect(await goalDraftHistory(db, 'alice', events)).toEqual([])
    } finally {
      sqlite.close()
    }
  })
})
