import { describe, expect, it } from 'vitest'
import { sqlQueryTool } from '../tools/sql-query'
import type { ToolContext } from '../types'

describe('sql_query 個人查詢', () => {
  it('工具說明不含真實 user id', () => {
    const desc = sqlQueryTool.prompt!({
      userId: 'c70dd161secret',
      models: { orchestrator: { model: '@cf/x/big' } },
    } as unknown as ToolContext)
    expect(desc).not.toContain('c70dd161secret')
    expect(desc).toContain('MY_*')
  })

  it('個人完攀 0 筆時提示要併入對話中提到的完攀', () => {
    const r = sqlQueryTool.formatResult!({ rows: [], template: 'MY_ASCENT_LIST' })
    expect(r.content).toContain('尚未記錄')
  })

  it('結果表格不顯示內部 id', () => {
    const r = sqlQueryTool.formatResult!({
      rows: [{ id: 'LD-1', crag_id: 'c1', name: '黏搭搭', grade: '5.9' }],
      template: 'MY_ASCENT_LIST',
    })
    expect(r.content).toContain('黏搭搭')
    expect(r.content).not.toContain('LD-1')
    expect(r.content).not.toContain('crag_id')
  })

  it('非個人模板不附對話提示', () => {
    const r = sqlQueryTool.formatResult!({ rows: [], template: 'COUNT_ROUTES_AT_CRAG' })
    expect(r.content).not.toContain('尚未記錄')
  })
})
