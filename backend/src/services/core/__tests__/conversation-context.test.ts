import { describe, expect, it, vi } from 'vitest'
import type { AIChatMessage, AIDocument, AISource, Env } from '../../../types'
import {
  buildCarryOverContext,
  buildCarryOverSummary,
  findPreviousTurnSources,
  isFollowUpQuery,
  isSameResponse,
  loadCarryOverDocuments,
  normalizeForMatch,
  rewriteFollowUpQuery,
  sanitizeRewrittenQuery,
} from '../conversation-context'

const history: AIChatMessage[] = [
  { role: 'user', content: '我剛完攀剃刀邊緣 5.10c，推薦我類似難度的路線' },
  {
    role: 'assistant',
    content:
      '根據你的攀岩經驗和剃刀邊緣 5.10c 的難度，推薦以下路線：⛰ [熱身路線](/crag/a/route/r1)，難度等級：5.10c',
  },
]

const sources: AISource[] = [
  { id: 'r1', type: 'route', title: '熱身路線', excerpt: '龍洞 · 5.10c · 運攀 · 校門口', score: 1 },
  { id: 'r2', type: 'route', title: '好痛', excerpt: '壽山 · 5.10c · 運攀 · 平台下', score: 0.9 },
  { id: 'v1', type: 'video', title: '影片', excerpt: '', score: 0.5 },
]

// 最小 D1 stub：依 SQL 關鍵字回不同結果
function fakeDb(opts: {
  logs?: Array<{ response: string; sources: string }>
  docs?: AIDocument[]
  bindSpy?: (args: unknown[]) => void
}): D1Database {
  return {
    prepare: (sql: string) => ({
      bind: (...args: unknown[]) => {
        opts.bindSpy?.(args)
        return {
          all: async () => ({
            results: sql.includes('ai_query_logs') ? (opts.logs ?? []) : (opts.docs ?? []),
          }),
        }
      },
    }),
  } as unknown as D1Database
}

function doc(
  id: string,
  text: string,
  metadata: Record<string, unknown> | null = null
): AIDocument {
  return {
    id: `doc-${id}`,
    type: 'route',
    source_id: id,
    text,
    metadata: metadata ? JSON.stringify(metadata) : null,
    embedding_id: `emb-${id}`,
    created_at: '',
    updated_at: '',
  }
}

describe('isFollowUpQuery', () => {
  it('沒有對話歷史一律不是追問', () => {
    expect(isFollowUpQuery('這些路線中哪一個有機會看到風景？', [])).toBe(false)
  })

  it('含指代詞且有歷史視為追問', () => {
    expect(isFollowUpQuery('這些路線中哪一個有機會看到風景？', history)).toBe(true)
    expect(isFollowUpQuery('其中最短的是哪條？', history)).toBe(true)
    expect(isFollowUpQuery('第二條的難度是多少', history)).toBe(true)
  })

  it('沿用既有的上下文依賴詞（還有 / 附近）', () => {
    expect(isFollowUpQuery('還有其他的嗎', history)).toBe(true)
  })

  it('獨立問題不是追問', () => {
    expect(isFollowUpQuery('龍洞有哪些 5.11 的運攀路線？', history)).toBe(false)
    // 「以上」是難度條件、bare 的「哪個」「這個」沒有指代對象
    expect(isFollowUpQuery('推薦 5.11 以上的運攀路線', history)).toBe(false)
    expect(isFollowUpQuery('哪個岩場適合新手？', history)).toBe(false)
    expect(isFollowUpQuery('這個週末龍洞天氣如何', history)).toBe(false)
  })
})

describe('normalizeForMatch', () => {
  it('去掉連結、標點與英數後只比 CJK 開頭', () => {
    const withLinks = '根據你的攀岩經驗，推薦 [熱身路線](/crag/a/route/r1)，難度 5.10c'
    const plain = '根據你的攀岩經驗，推薦 熱身路線，難度 5.10c'
    expect(normalizeForMatch(withLinks)).toBe(normalizeForMatch(plain))
  })

  it('簡繁差異不影響比對', () => {
    expect(normalizeForMatch('根据你的攀岩经验')).toBe(normalizeForMatch('根據你的攀岩經驗'))
  })
})

describe('isSameResponse', () => {
  const body = '根據你的攀岩經驗和剃刀邊緣的難度，推薦以下路線：熱身路線、好痛、表皮摩擦力'

  it('log 端多了 judge 免責前綴仍視為同一則', () => {
    expect(isSameResponse(`⚠️ 部分資訊來自推斷，建議實地確認\n\n${body}`, body)).toBe(true)
  })

  it('前端端保留串流的 SUGGESTIONS 尾段仍視為同一則', () => {
    expect(isSameResponse(body, `${body}\n---SUGGESTIONS---\n1. 這些路線有影片嗎？`)).toBe(true)
  })

  it('補上 YouTube 圖示連結後，追問仍能找到同一輪的來源', () => {
    const raw = '首選 [高檔快扣](/crag/longdong/route/A)，岩場區域：後門，路線長度：28m。'
    const enriched = raw.replace('，岩場', ' [觀看影片](https://youtube.com/watch?v=abc)，岩場')
    expect(isSameResponse(raw, enriched)).toBe(true)
    expect(isSameResponse(raw, enriched.replace('高檔快扣', '秘密開關'))).toBe(false)
  })

  it('不同回答不會誤配', () => {
    expect(isSameResponse('龍洞校門口有以下幾條入門路線可以參考看看', body)).toBe(false)
  })
})

describe('findPreviousTurnSources', () => {
  it('匿名使用者回傳空陣列且不查 DB', async () => {
    const bindSpy = vi.fn()
    const result = await findPreviousTurnSources(fakeDb({ bindSpy }), null, history)
    expect(result).toEqual([])
    expect(bindSpy).not.toHaveBeenCalled()
  })

  it('以回答開頭比對找出對應 log，並過濾掉 video 來源', async () => {
    const db = fakeDb({
      logs: [
        { response: '另一個對話的回答內容完全不同的文字', sources: JSON.stringify(sources) },
        {
          response:
            '根據你的攀岩經驗和剃刀邊緣 5.10c 的難度，推薦以下路線：⛰ 熱身路線，難度等級：5.10c',
          sources: JSON.stringify(sources),
        },
      ],
    })
    const result = await findPreviousTurnSources(db, 'u1', history)
    expect(result.map((s) => s.id)).toEqual(['r1', 'r2'])
  })

  it('沒有任何 log 對得上就回傳空陣列', async () => {
    const db = fakeDb({
      logs: [{ response: '完全不相干的回答', sources: JSON.stringify(sources) }],
    })
    expect(await findPreviousTurnSources(db, 'u1', history)).toEqual([])
  })

  it('DB 例外時安全降級', async () => {
    const db = {
      prepare: () => {
        throw new Error('boom')
      },
    } as unknown as D1Database
    expect(await findPreviousTurnSources(db, 'u1', history)).toEqual([])
  })
})

describe('loadCarryOverDocuments', () => {
  it('依 sources 順序回傳文件，缺的略過', async () => {
    const db = fakeDb({ docs: [doc('r2', '路線名稱：好痛'), doc('r1', '路線名稱：熱身路線')] })
    const result = await loadCarryOverDocuments(db, sources)
    expect(result.map((d) => d.source_id)).toEqual(['r1', 'r2'])
  })

  it('沒有 sources 不查 DB', async () => {
    const bindSpy = vi.fn()
    expect(await loadCarryOverDocuments(fakeDb({ bindSpy }), [])).toEqual([])
    expect(bindSpy).not.toHaveBeenCalled()
  })
})

describe('buildCarryOverContext / buildCarryOverSummary', () => {
  it('完整文件區塊含標頭、路線連結與分隔線', () => {
    const ctx = buildCarryOverContext([
      doc('r1', '路線名稱：熱身路線\n難度等級：5.10c', { crag_id: 'c1' }),
      doc('r2', '路線名稱：好痛'),
    ])
    expect(ctx).toContain('上一輪回答提及的路線')
    expect(ctx).toContain('路線連結：/crag/c1/route/r1')
    expect(ctx).toContain('\n\n---\n\n')
    expect(ctx).toContain('路線名稱：好痛')
  })

  it('空文件回傳 null', () => {
    expect(buildCarryOverContext([])).toBeNull()
    expect(buildCarryOverSummary([])).toBeNull()
  })

  it('精簡清單只列名稱與摘要', () => {
    const summary = buildCarryOverSummary(sources.slice(0, 2))
    expect(summary).toContain('- 熱身路線（龍洞 · 5.10c · 運攀 · 校門口）')
    expect(summary).toContain('- 好痛（壽山 · 5.10c · 運攀 · 平台下）')
  })
})

describe('sanitizeRewrittenQuery', () => {
  it('取第一行並去掉前綴與引號', () => {
    expect(
      sanitizeRewrittenQuery(
        '改寫後的問題：「熱身路線、好痛哪一條看得到風景？」\n（說明）',
        '這些哪條'
      )
    ).toBe('熱身路線、好痛哪一條看得到風景？')
  })

  it('空白、過長或與原句相同視為失敗', () => {
    expect(sanitizeRewrittenQuery('', 'q')).toBeNull()
    expect(sanitizeRewrittenQuery('x'.repeat(200), 'q')).toBeNull()
    expect(sanitizeRewrittenQuery('這些哪條', '這些哪條')).toBeNull()
  })
})

describe('rewriteFollowUpQuery', () => {
  function envWith(run: (...args: unknown[]) => Promise<unknown>): Env {
    return { AI: { run } } as unknown as Env
  }

  it('改寫成功回傳獨立問題與 usage', async () => {
    const run = vi.fn(async () => ({
      response: '熱身路線、好痛、表皮摩擦力這幾條路線中，哪一條攀到頂能看到風景？',
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    }))
    const result = await rewriteFollowUpQuery({
      env: envWith(run),
      query: '這些路線中哪一個有機會看到風景？',
      recentHistory: history,
      previousSources: sources.slice(0, 2),
      model: 'test-model',
    })
    expect(result?.rewritten).toContain('熱身路線')
    expect(result?.usage.total_tokens).toBe(120)
    // prompt 應帶入上一輪的路線名稱，模型才有東西可代換
    const prompt = (run.mock.calls[0] as unknown[])[1] as { messages: Array<{ content: string }> }
    expect(prompt.messages[0].content).toContain('熱身路線、好痛')
    expect(prompt.messages[0].content).toContain('使用繁體中文')
  })

  it('依 locale 指定改寫輸出語言，且 query 含 $ 樣式不會被展開', async () => {
    const run = vi.fn(async () => ({ response: 'Which of 熱身路線 or 好痛 has a view?' }))
    await rewriteFollowUpQuery({
      env: envWith(run),
      query: "which of these has a view? $& $'",
      recentHistory: history,
      previousSources: sources.slice(0, 2),
      model: 'test-model',
      locale: 'en',
    })
    const prompt = (run.mock.calls[0] as unknown[])[1] as { messages: Array<{ content: string }> }
    expect(prompt.messages[0].content).toContain('使用English')
    expect(prompt.messages[0].content).toContain("$& $'")
  })

  it('以 binding 方法呼叫 env.AI.run（保留 this），真實 Workers AI binding 才不會丟 TypeError', async () => {
    // 模擬 Workers AI binding：run 是依賴 this 私有欄位的 class 方法，脫離物件呼叫會丟 TypeError
    class FakeAiBinding {
      #options: Record<string, unknown> = {}
      calls: unknown[][] = []
      async run(...args: unknown[]) {
        this.#options = { gateway: args[2] }
        this.calls.push(args)
        return {
          choices: [
            {
              message: { content: '熱身路線、好痛這幾條路線中，哪一條最短？' },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 200, completion_tokens: 20, total_tokens: 220 },
        }
      }
    }
    const ai = new FakeAiBinding()
    const result = await rewriteFollowUpQuery({
      env: { AI: ai } as unknown as Env,
      query: '這些路線中哪一條最短？',
      recentHistory: history,
      previousSources: sources.slice(0, 2),
      model: '@cf/deepseek-ai/deepseek-v4.1-flash-1017',
    })
    expect(ai.calls).toHaveLength(1)
    expect(result?.rewritten).toBe('熱身路線、好痛這幾條路線中，哪一條最短？')
    // deepseek-v4 家族要帶 enable_thinking=false，120 token 才不會被推理吃光
    expect((ai.calls[0][1] as Record<string, unknown>).chat_template_kwargs).toEqual({
      enable_thinking: false,
    })
  })

  it('3040 容量不足時重試一次', async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(new Error('AiError: 3040: Capacity temporarily exceeded'))
      .mockResolvedValueOnce({ response: '熱身路線、好痛這幾條路線中，哪一條最短？' })
    const result = await rewriteFollowUpQuery({
      env: envWith(run),
      query: '這些路線中哪一條最短？',
      recentHistory: history,
      previousSources: sources.slice(0, 2),
      model: 'test-model',
    })
    expect(run).toHaveBeenCalledTimes(2)
    expect(result?.rewritten).toBe('熱身路線、好痛這幾條路線中，哪一條最短？')
  })

  it('模型失敗時回傳 null，不拋錯', async () => {
    const result = await rewriteFollowUpQuery({
      env: envWith(async () => {
        throw new Error('down')
      }),
      query: '這些哪條',
      recentHistory: history,
      previousSources: [],
      model: 'test-model',
    })
    expect(result).toBeNull()
  })
})
