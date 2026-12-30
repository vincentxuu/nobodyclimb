import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { generateAccessToken } from '../../middleware/auth'
import type { Env } from '../../types'
import { aiRoutes } from '../ai'
import { localD1 } from './local-d1'

describe.each(['agent', 'pipeline', 'graph'])('%s 入門問題', (mode) => {
  it.each([false, true])('以本人身分取得清單，只計入實際消耗，串流 %s', async (stream) => {
    const sql = new DatabaseSync(':memory:')
    const tasks: Promise<unknown>[] = []
    try {
      sql.exec(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'))
      sql.exec(
        "INSERT INTO users(id,email,username) VALUES ('u','user@example.test','owner'); INSERT INTO climber_ranks(id,name,display_name,daily_ai_limit,color) VALUES ('foothill','foothill','麓',2,'gray')"
      )
      sql
        .prepare("INSERT INTO ai_config(key,value) VALUES ('ai_mode',?),('use_langgraph_engine',?)")
        .run(mode === 'agent' ? 'agent' : 'pipeline', mode === 'graph' ? '1' : '0')
      const run = vi.fn(async (_model: string, input: { messages: { content: string }[] }) => {
        if (input.messages[0].content.includes('groundedness')) {
          return { response: JSON.stringify({ groundedness: 1, quality: 4, constraint_ok: true }) }
        }
        return {
          response: JSON.stringify({
            tool: 'general_knowledge',
            query_type: 'general-knowledge',
            params: {},
            confidence: 0.98,
          }),
          usage: { prompt_tokens: 171, completion_tokens: 25, total_tokens: 196 },
        }
      })
      const env = {
        DB: localD1(sql),
        JWT_SECRET: crypto.randomUUID(),
        JWT_ISSUER: 'test',
        CACHE: { get: async () => null, put: vi.fn(), delete: vi.fn() },
        AGENT_STORAGE: { get: async () => null },
        AI: { run },
      } as unknown as Env
      const token = await generateAccessToken(env, {
        sub: 'u',
        email: 'user@example.test',
        role: 'user',
      })
      const res = await aiRoutes.request(
        stream ? '/ask?stream=true' : '/ask',
        {
          method: 'POST',
          headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
          body: JSON.stringify({
            query: '攀岩初學者要準備哪些器材？',
            locale: 'zh',
            supports_preview: true,
          }),
        },
        env,
        {
          waitUntil: (task: Promise<unknown>) => tasks.push(task),
          passThroughOnException() {},
        } as never
      )
      expect(res.status).toBe(200)
      const events = stream
        ? (await res.text())
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => JSON.parse(line.slice(5)))
        : []
      const response = stream ? events.at(-1) : (await res.json()).data
      if (stream) {
        expect(response.type).toBe('done')
        expect(events.filter((event) => event.type === 'done')).toHaveLength(1)
        const tokens = events.filter((event) => event.type === 'token')
        if (tokens.length) expect(tokens.map((event) => event.token).join('')).toBe(response.answer)
      }
      await Promise.all(tasks)
      expect(
        events.filter((event) => ['error', 'safety', 'draft', 'preview'].includes(event.type))
      ).toEqual([])
      expect(response.answer).toContain('攀岩鞋')
      expect(response.safety).toBeUndefined()
      expect(response.query_id).toBeTruthy()
      expect(response.sources).toEqual([])
      expect(response.suggested_questions).toEqual([])
      expect(sql.prepare('SELECT rule_id FROM agent_safety_events').all()).toEqual([])
      const row = sql
        .prepare('SELECT user_id, token_count, pipeline_trace FROM ai_query_logs WHERE id=?')
        .get(response.query_id)!
      const tokens = mode === 'agent' ? 0 : 196
      expect(row).toMatchObject({ user_id: 'u', token_count: tokens })
      const trace = JSON.parse(String(row.pipeline_trace))
      if (mode === 'agent') expect(trace.routing.answerSource).toBe('equipment-guide')
      else {
        expect(trace.query_parsing.tool).toBe('general_knowledge')
        expect(trace.answer_source).toBe('equipment-guide')
      }
      expect(
        sql.prepare("SELECT daily_ai_used,daily_token_used FROM user_ranks WHERE user_id='u'").get()
      ).toEqual({ daily_ai_used: 1, daily_token_used: tokens })
      // 保留圖引擎既有的非串流評分，不能評空字串或將評分算成使用者生成。
      const judge = mode === 'graph' && !stream
      expect(run).toHaveBeenCalledTimes(mode === 'agent' ? 0 : judge ? 2 : 1)
      if (judge) {
        const { messages } = run.mock.calls[1][1]
        expect(messages[0].content).toContain('groundedness')
        expect(messages[1].content).toContain('攀岩鞋')
        expect(messages[1].content).toContain('吊帶')
      }
    } finally {
      await Promise.allSettled(tasks)
      sql.close()
    }
  })
})
