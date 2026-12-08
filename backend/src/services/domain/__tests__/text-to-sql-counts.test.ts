import { describe, expect, it } from 'vitest'
import { formatSqlFallback, formatSqlRowForLLM } from '../../core/documents'
import { correctSqlTemplate, inferSqlQuery } from '../../tools/parse-query'
import {
  buildGradeFilter,
  gradeCompareSql,
  normalizeGradeParams,
  TextToSqlService,
} from '../text-to-sql'

// 只記錄 SQL 與 bind 參數的假 D1
function captureDb(rows: Record<string, unknown>[] = []) {
  const calls: Array<{ sql: string; binds: unknown[] }> = []
  const db = {
    prepare(sql: string) {
      return {
        bind(...binds: unknown[]) {
          calls.push({ sql, binds })
          return { all: async () => ({ results: rows }) }
        },
      }
    },
  } as unknown as D1Database
  return { db, calls }
}

// 用 JS 模擬 gradeCompareSql 產生的 SQLite 運算，驗證 YDS 比較語意
function sqliteGradeAtLeast(grade: string, min: string): boolean {
  const frag = gradeCompareSql('g', '>=', min)
  if (!frag) return true
  if (!grade.startsWith('5.') || !/[0-9]/.test(grade[2] ?? '')) return false
  const major = Number.parseInt(grade.slice(2), 10)
  const letter = grade.slice(2 + String(major).length, 3 + String(major).length).toLowerCase()
  const [m, , l] = frag.binds as [number, number, string]
  if (frag.binds.length === 1) return major >= m
  return major > m || (major === m && letter >= l)
}

describe('GT-008：龍洞有幾條路線 → 計數結果要帶到 LLM', () => {
  it('formatSqlRowForLLM 保留 count，不再只剩「。」', () => {
    const line = formatSqlRowForLLM({ crag_name: '龍洞', count: 616 })
    expect(line).toContain('616')
    expect(line).toContain('龍洞')
    expect(formatSqlRowForLLM({ count: 616 })).toBe('數量：616。')
  })

  it('formatSqlRowForLLM 保留排名 / 分佈的數字（GT-036）', () => {
    expect(formatSqlRowForLLM({ name: '龍洞', region: '新北', route_count: 243 })).toBe(
      '⛰ 龍洞，地區：新北，路線數量：243。'
    )
    expect(formatSqlRowForLLM({ grade: '5.11a', count: 63 })).toBe('難度等級：5.11a，數量：63。')
    expect(formatSqlRowForLLM({ _summary: '共 616 條路線' })).toBe('共 616 條路線。')
  })

  it('路線列欄位格式不變，id 不外露', () => {
    expect(
      formatSqlRowForLLM({
        id: 'r1',
        crag_id: 'longdong',
        name: '磨繩子',
        grade: '5.11b',
        route_type: 'sport',
      })
    ).toBe('⛰ 磨繩子，難度等級：5.11b，類型：運攀。')
  })

  it('formatSqlFallback 計數用真實數字與岩場名稱', () => {
    expect(formatSqlFallback([{ crag_name: '龍洞', count: 616 }], 'COUNT_ROUTES_AT_CRAG')).toBe(
      '龍洞共有 616 條路線。'
    )
  })

  it('formatSqlFallback 排名逐岩場列出數量，而不是「共有 5 條路線」', () => {
    const out = formatSqlFallback(
      [
        { name: '龍洞', region: '新北', route_count: 243 },
        { name: '墾丁', region: '屏東', route_count: 73 },
      ],
      'RANK_CRAGS_BY_ROUTES'
    )
    expect(out).toContain('龍洞：243 條')
    expect(out).toContain('墾丁：73 條')
    expect(out).not.toContain('共有 2 條路線')
  })

  it('COUNT_ROUTES_AT_CRAG 依 crag_id 計數並回傳岩場名稱', async () => {
    const { db, calls } = captureDb([{ crag_name: '龍洞', count: 616 }])
    const svc = new TextToSqlService(db)
    const { rows } = await svc.execute('COUNT_ROUTES_AT_CRAG', {
      crag_name: '龍洞',
      crag_id: 'longdong',
    })
    expect(rows).toEqual([{ crag_name: '龍洞', count: 616 }])
    expect(calls[0].sql).toContain('COUNT(r.id) as count')
    expect(calls[0].binds).toEqual(['longdong'])
  })

  it('COUNT_ROUTES_AT_CRAG 套用難度 / 類型條件（「墾丁有幾條 5.12 運攀」不能回岩場總數）', async () => {
    const { db, calls } = captureDb([{ crag_name: '墾丁', count: 1 }])
    const svc = new TextToSqlService(db)
    await svc.execute('COUNT_ROUTES_AT_CRAG', {
      crag_id: 'kenting',
      grade: '5.12',
      route_type: '運攀',
    })
    expect(calls[0].sql).toContain('r.grade LIKE ?')
    expect(calls[0].sql).toContain('r.route_type = ?')
    expect(calls[0].binds).toEqual(['5.12%', 'sport', 'kenting'])
  })
})

describe('GT-036：各岩場 5.11 以上的路線數量', () => {
  it('regex 安全網推斷 RANK_CRAGS_BY_ROUTES + grade_min', () => {
    const names = ['龍洞', '墾丁', '壽山', '德芙蘭', '關子嶺']
    expect(inferSqlQuery('各岩場 5.11 以上的路線數量統計', names)).toEqual({
      template: 'RANK_CRAGS_BY_ROUTES',
      params: { grade_min: '5.11', limit: 20 },
    })
    expect(inferSqlQuery('龍洞有多少條路線？', names)).toEqual({
      template: 'COUNT_ROUTES_AT_CRAG',
      params: { crag_name: '龍洞' },
    })
    expect(inferSqlQuery('龍洞有幾條 5.11 以上的運攀', names)).toEqual({
      template: 'COUNT_ROUTES_AT_CRAG',
      params: { crag_name: '龍洞', grade_min: '5.11', route_type: 'sport' },
    })
  })

  it('LLM 對跨岩場問題選了單一岩場模板（GRADE_DISTRIBUTION 無 crag）時校正為排名', () => {
    const names = ['龍洞', '墾丁']
    expect(
      correctSqlTemplate('各岩場 5.11 以上的路線數量統計', names, 'GRADE_DISTRIBUTION', {
        grade: '5.11+',
      })
    ).toEqual({ template: 'RANK_CRAGS_BY_ROUTES', params: { grade_min: '5.11', limit: 20 } })
    // 已選對模板 / 有指定岩場 → 不動
    expect(
      correctSqlTemplate('各岩場 5.11 以上的路線數量統計', names, 'RANK_CRAGS_BY_ROUTES', {})
    ).toBeNull()
    expect(
      correctSqlTemplate('龍洞各難度幾條', names, 'GRADE_DISTRIBUTION', { crag_name: '龍洞' })
    ).toBeNull()
  })

  it('LLM 給的「5.11以上」/「>=5.11」正規化為 grade_min，DB 真實等級 5.10+ 不動', () => {
    expect(normalizeGradeParams({ grade: '5.11以上' })).toEqual({ grade_min: '5.11' })
    expect(normalizeGradeParams({ grade: '5.11 以上' })).toEqual({ grade_min: '5.11' })
    expect(normalizeGradeParams({ grade: '>=5.11' })).toEqual({ grade_min: '5.11' })
    expect(normalizeGradeParams({ grade: '5.10以下' })).toEqual({ grade_max: '5.10' })
    expect(normalizeGradeParams({ grade: '5.10+' })).toEqual({ grade: '5.10+' })
  })

  it('RANK_CRAGS_BY_ROUTES 把難度條件放在 JOIN ON（沒有符合路線的岩場仍列 0）', async () => {
    const { db, calls } = captureDb([])
    const svc = new TextToSqlService(db)
    await svc.execute('RANK_CRAGS_BY_ROUTES', { grade: '5.11以上', limit: 20 })
    const { sql, binds } = calls[0]
    expect(sql).toMatch(
      /LEFT JOIN routes r ON c\.id = r\.crag_id AND .*CAST\(substr\(r\.grade, 3\) AS INTEGER\) >= \?.* GROUP BY c\.id/
    )
    expect(sql).not.toContain('WHERE')
    expect(binds).toEqual([11, 20])
  })

  it('難度比較是數值比較：5.9 不算 5.11 以上（字串比較 "5.9" >= "5.11" 會成立）', () => {
    expect('5.9' >= '5.11').toBe(true) // 舊寫法的問題
    expect(sqliteGradeAtLeast('5.9', '5.11')).toBe(false)
    expect(sqliteGradeAtLeast('5.6', '5.11')).toBe(false)
    expect(sqliteGradeAtLeast('5.11a', '5.11')).toBe(true)
    expect(sqliteGradeAtLeast('5.13b+', '5.11')).toBe(true)
    expect(sqliteGradeAtLeast('5.??', '5.11')).toBe(false)
    expect(sqliteGradeAtLeast('V5', '5.11')).toBe(false)
    expect(sqliteGradeAtLeast('5.11b', '5.11c')).toBe(false)
    expect(sqliteGradeAtLeast('5.11d', '5.11c')).toBe(true)
    expect(sqliteGradeAtLeast('5.12a', '5.11c')).toBe(true)
  })

  it('清單 / 候選集的 grade_min 也改用數值比較', () => {
    const filter = buildGradeFilter('r.grade', { gradeMin: '5.11' })
    expect(filter.sql).not.toContain("r.grade >= '")
    expect(filter.sql).toContain('CAST(substr(r.grade, 3) AS INTEGER) >= ?')
    expect(filter.binds).toEqual([11])
  })
})
