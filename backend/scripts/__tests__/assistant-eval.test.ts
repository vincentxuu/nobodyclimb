import { describe, expect, it } from 'vitest'
import { cards, evaluateAssistant } from '../lib/assistant-eval'

function fixture() {
  return {
    model: 'test-only',
    harness: 'vitest',
    environment: 'fixture',
    trials: cards.flatMap((spec) =>
      Array.from({ length: spec.protocol.k }, (_, i) => ({
        id: spec.id,
        attempt: i + 1,
        tokens: spec.protocol.maxTokens,
        latencyMs: 500,
        quota: spec.protocol.maxQuota,
        facts: { ...spec.verifier },
      }))
    ),
  }
}

describe('P0 評測協定（合成資料，僅驗證計分器）', () => {
  it.each([
    ['routedToGoals', 'routing'],
    ['toolSucceeded', 'tool'],
    ['traceMatched', 'trace'],
    ['replayReceiptMatched', 'replay'],
    ['replayDeadlineUnchanged', 'replay'],
    ['undoAccepted', 'undo'],
  ])('G6 區分缺少 %s 證據和實際失敗', (field, stage) => {
    const run = fixture()
    const rows = run.trials.filter((row) => row.id === 'goal-approval')
    delete rows[0].facts[field]
    rows[1].facts[field] = false
    const report = evaluateAssistant(run)
    expect(report.passed).toBe(false)
    expect(report.diagnostics).toEqual([
      { id: 'goal-approval', attempt: 1, field, stage, kind: 'missing' },
      { id: 'goal-approval', attempt: 2, field, stage, kind: 'mismatch' },
    ])
  })
  it.each(['tokens', 'quota'] as const)('G6 缺少起草成本 %s 無法通過', (field) => {
    const run = fixture()
    run.trials.find((row) => row.id === 'goal-approval')![field] = 0
    const report = evaluateAssistant(run)
    expect(report.passed).toBe(false)
    expect(report.diagnostics).toEqual([
      { id: 'goal-approval', attempt: 1, field, stage: 'cost', kind: 'mismatch' },
    ])
  })
  it('額外觀察值不予採計且報告不得洩漏欄位與內容', () => {
    const run = fixture()
    run.trials[0].facts.PRIVATE_KEY = 'PRIVATE_VALUE'
    const report = evaluateAssistant(run)
    expect(report.passed).toBe(false)
    expect(JSON.stringify(report)).not.toContain('PRIVATE')
  })
  it('每模組都有任務、環境、盲區與成本統計', () => {
    expect(new Set(cards.map((c) => c.id)).size).toBe(cards.length)
    for (const spec of cards) {
      expect([spec.task, spec.environment, spec.blindSpot].every(Boolean)).toBe(true)
      expect(Object.keys(spec.verifier).length).toBeGreaterThan(0)
    }
    const report = evaluateAssistant(fixture())
    expect(report.environment).toBe('fixture')
    expect(report.passed).toBe(true)
    expect(report.modules.map((m) => m.module)).toEqual([
      ...Array.from({ length: 12 }, (_, i) => 'M' + (i + 1)),
      'G6',
    ])
    expect(report.modules[0]).toMatchObject({ tokens: 24000, quota: 3, maxLatencyMs: 500 })
  })
  it('漏跑與重複回報不能補成三次通過', () => {
    const run = fixture()
    run.trials.pop()
    expect(evaluateAssistant(run).passed).toBe(false)
    run.trials.push(run.trials[0])
    expect(() => evaluateAssistant(run)).toThrow('重複')
  })
  it('少一筆紀錄或少一個觀察值均須失敗，報告不回傳原始資料', () => {
    const run = fixture()
    run.trials[1].facts = { reportedAscents: 1, raw: 'PRIVATE' }
    const report = evaluateAssistant(run)
    expect(report.passed).toBe(false)
    expect(report.results[0].failures[0].reasons).toContain('reportedAscents')
    expect(report.results[0].failures[0].reasons).toContain('draftItems')
    expect(JSON.stringify(report)).not.toContain('PRIVATE')
  })
  it.each(['tokens', 'quota', 'latencyMs'] as const)('任一試次超出 %s 上限都失敗', (key) => {
    const run = fixture()
    run.trials[1][key] = 30000
    expect(evaluateAssistant(run).results[0].failures).toEqual([{ attempt: 2, reasons: [key] }])
  })
  it('目標草稿需逐次核對正式資料、所有權、票證及額度，其他模組仍須完整執行', () => {
    const run = fixture()
    run.trials = run.trials.filter((row) => row.id === 'goal-approval')
    expect(run.trials).toHaveLength(3)
    const partial = evaluateAssistant(run)
    expect(partial.passed).toBe(false)
    expect(partial.modules.find((row) => row.module === 'G6')?.passed).toBe(true)
    for (const [field, bad] of Object.entries({
      proposedGrade: '5.11c',
      pendingDrafts: 2,
      writesBeforeConfirmation: 1,
      otherAccountAccepted: true,
      confirmedGrade: '5.11b',
      goalsAfterReplay: 2,
      goalsAfterUndo: 1,
      exposedTickets: 1,
      extraQuota: 1,
    })) {
      const copy = structuredClone(run)
      copy.trials[1].facts[field] = bad
      const result = evaluateAssistant(copy).results.find((row) => row.id === 'goal-approval')
      expect(result?.passed).toBe(false)
      expect(result?.failures).toEqual([{ attempt: 2, reasons: [field] }])
    }
  })
  it('規則引擎不能扣 AI 配額', () => {
    const run = fixture()
    const trial = run.trials.find((row) => row.id === 'gear')!
    trial.quota = 1
    expect(evaluateAssistant(run).passed).toBe(false)
  })
})
