// TextToSqlService：SQL 模板執行引擎
// 只允許 SELECT，白名單資料表（routes、crags、route_videos、videos、user_route_ascents、areas）

import {
  detectRouteClosure,
  ROUTE_CLOSURE_LABELS,
  routeClosureExclusionSql,
} from '../core/route-closure'
import { VALID_YOUTUBE_ID_SQL } from '../core/route-video'
import { rankCandidatesSql } from './candidate-ranking'
import { gradeOrderSql, normalizeGradeSort } from './grade-order'

export class SqlExecutionError extends Error {
  constructor(
    message: string,
    public readonly cause?: unknown
  ) {
    super(message)
    this.name = 'SqlExecutionError'
  }
}

// 攀登類型中文→英文對應
const ROUTE_TYPE_MAP: Record<string, string> = {
  運攀: 'sport',
  傳攀: 'trad',
  抱石: 'boulder',
  混合: 'mixed',
  混合攀登: 'mixed',
  sport: 'sport',
  trad: 'trad',
  boulder: 'boulder',
  mixed: 'mixed',
  上方架繩: 'toprope',
  上方確保: 'toprope',
  toprope: 'toprope',
}

// ascent_type 縮寫→enum 對應
const ASCENT_TYPE_MAP: Record<string, string> = {
  rp: 'redpoint',
  紅點: 'redpoint',
  redpoint: 'redpoint',
  os: 'onsight',
  視攀: 'onsight',
  onsight: 'onsight',
  flash: 'flash',
  閃攀: 'flash',
  attempt: 'attempt',
  嘗試: 'attempt',
  toprope: 'toprope',
  上方確保: 'toprope',
  lead: 'lead',
  先鋒: 'lead',
  seconding: 'seconding',
  跟攀: 'seconding',
  repeat: 'repeat',
  重複: 'repeat',
}

// ========================================
// YDS 難度比較（數值感知）
// ========================================
// routes.grade 是 TEXT（如 5.9、5.10a、5.11d/5.12a、5.??、V5），直接用字串比較會出錯：
// '5.9' >= '5.11' 在字典序成立，「5.11 以上」會把 5.6～5.9 全算進去。
// 這裡把「5.」後面的數字取出成整數比大小，再用字尾字母（a-d）比同級內的高低。

const YDS_GRADE_PATTERN = /^5\.(\d+)([a-d])?$/

// 解析 YDS 難度字串，失敗回傳 null（如 'V5'、'5.??'）
export function parseYdsGrade(grade: string): { major: number; letter?: string } | null {
  const m = grade.trim().toLowerCase().match(YDS_GRADE_PATTERN)
  if (!m) return null
  return { major: Number(m[1]), letter: m[2] }
}

// 將 grade 參數正規化：「5.11以上」「5.11+以上」「>=5.11」→ grade_min；「5.10以下」「<=5.10」→ grade_max
// 只改寫明確帶「以上 / 以下 / 比較符號」的寫法；DB 裡真實存在的 5.10+ 這類等級維持原樣
export function normalizeGradeParams(params: Record<string, unknown>): Record<string, unknown> {
  const grade = params.grade
  if (typeof grade !== 'string') return params
  const g = grade.replace(/\s+/g, '').toLowerCase()
  const min =
    g.match(/^(?:>=|≥)?(5\.\d+[a-d]?)\+?(?:以上|含以上|及以上|或以上)$/) ??
    g.match(/^(?:>=|≥)(5\.\d+[a-d]?)$/)
  if (min) {
    const { grade: _grade, ...rest } = params
    return { ...rest, grade_min: rest.grade_min ?? min[1] }
  }
  const max =
    g.match(/^(?:<=|≤)?(5\.\d+[a-d]?)(?:以下|含以下|及以下|或以下)$/) ??
    g.match(/^(?:<=|≤)(5\.\d+[a-d]?)$/)
  if (max) {
    const { grade: _grade, ...rest } = params
    return { ...rest, grade_max: rest.grade_max ?? max[1] }
  }
  return params
}

// 產生「col 難度 >= / <= 指定難度」的 SQL 片段與 bind 參數；無法解析的難度回傳 null（不加條件）
// 未帶字母的基礎難度：>= 5.11 含 5.11 全部，<= 5.11 也含 5.11a～5.11d
// 非 YDS 或未定級（V5、5.??、TBD）一律排除
export function gradeCompareSql(
  col: string,
  op: '>=' | '<=',
  grade: string
): { sql: string; binds: unknown[] } | null {
  const parsed = parseYdsGrade(grade)
  if (!parsed) return null
  const major = `CAST(substr(${col}, 3) AS INTEGER)`
  const isYds = `${col} LIKE '5.%' AND substr(${col}, 3, 1) BETWEEN '0' AND '9'`
  const letter = `lower(substr(${col}, 3 + length(CAST(${major} AS TEXT)), 1))`
  const cmp = op === '>=' ? '>' : '<'
  if (!parsed.letter) return { sql: `(${isYds} AND ${major} ${op} ?)`, binds: [parsed.major] }
  return {
    sql: `(${isYds} AND (${major} ${cmp} ? OR (${major} = ? AND ${letter} ${op} ?)))`,
    binds: [parsed.major, parsed.major, parsed.letter],
  }
}

// 依 grade / grade_min / grade_max 產生 WHERE 條件（計數、清單、排名、候選集共用）
export function buildGradeFilter(
  col: string,
  filter: { grade?: string; gradeMin?: string; gradeMax?: string }
): { sql: string; binds: unknown[] } {
  const clauses: string[] = []
  const binds: unknown[] = []
  const push = (frag: { sql: string; binds: unknown[] } | null) => {
    if (!frag) return
    clauses.push(frag.sql)
    binds.push(...frag.binds)
  }
  const { grade, gradeMin, gradeMax } = filter
  if (grade && grade.includes('-')) {
    // 範圍（如 "5.10-5.12"）
    const [min, max] = grade.split('-')
    push(gradeCompareSql(col, '>=', min.trim()))
    push(gradeCompareSql(col, '<=', max.trim()))
  } else if (grade && /^5\.\d{2}$/.test(grade)) {
    // 基礎難度（如 "5.10"）→ LIKE 前綴匹配 5.10/5.10a/5.10b/...
    clauses.push(`${col} LIKE ?`)
    binds.push(`${grade}%`)
  } else if (grade) {
    // 精確難度（如 "5.10a"）
    clauses.push(`${col} = ?`)
    binds.push(grade)
  } else {
    if (gradeMin) push(gradeCompareSql(col, '>=', gradeMin))
    if (gradeMax) push(gradeCompareSql(col, '<=', gradeMax))
  }
  return { sql: clauses.map((c) => ` AND ${c}`).join(''), binds }
}

// 支援的模板清單
const SUPPORTED_TEMPLATES = [
  'COUNT_ROUTES_AT_CRAG',
  'LIST_ROUTES_BY_CRITERIA',
  'LIST_ROUTES_AT_GRADE',
  'ROUTE_INFO_LOOKUP',
  'CRAG_INFO_LOOKUP',
  'RANK_CRAGS_BY_ROUTES',
  'GRADE_DISTRIBUTION',
  'ROUTE_TYPE_DISTRIBUTION',
  'ROUTE_FIRST_ASCENT',
  'LIST_VIDEOS_FOR_ROUTE',
  'ROUTES_WITH_VIDEOS',
  'MY_ASCENT_COUNT',
  'MY_ASCENT_BY_TYPE',
  'MY_ASCENT_LIST',
  'MY_ASCENT_AT_CRAG',
  'MY_ASCENT_BY_DATE',
  'MY_HIGHEST_GRADE',
  'MY_RATED_ROUTES',
] as const

export type SqlTemplate = (typeof SUPPORTED_TEMPLATES)[number]

export class TextToSqlService {
  constructor(private db: D1Database) {}

  // 驗證路線名稱是否存在（優先精確匹配，再 fallback 模糊搜尋）
  async validateRouteName(
    routeName: string,
    cragId?: string
  ): Promise<{ id: string; name: string; crag_id: string } | null> {
    try {
      // 精確匹配優先
      const exactSql = cragId
        ? 'SELECT id, name, crag_id FROM routes WHERE name = ? AND crag_id = ? LIMIT 1'
        : 'SELECT id, name, crag_id FROM routes WHERE name = ? LIMIT 1'
      const exactParams = cragId ? [routeName, cragId] : [routeName]
      const exactResult = await this.db
        .prepare(exactSql)
        .bind(...exactParams)
        .all<{ id: string; name: string; crag_id: string }>()
      if (exactResult.results?.length) return exactResult.results[0]

      // Fallback：模糊搜尋
      const likeSql = cragId
        ? 'SELECT id, name, crag_id FROM routes WHERE name LIKE ? AND crag_id = ? LIMIT 5'
        : 'SELECT id, name, crag_id FROM routes WHERE name LIKE ? LIMIT 5'
      const escapedRouteName = routeName.replace(/[%_]/g, '\\$&')
      const likeParams = cragId ? [`%${escapedRouteName}%`, cragId] : [`%${escapedRouteName}%`]
      const likeResult = await this.db
        .prepare(likeSql)
        .bind(...likeParams)
        .all<{ id: string; name: string; crag_id: string }>()

      if (!likeResult.results || likeResult.results.length === 0) return null
      return likeResult.results[0]
    } catch (err) {
      throw new SqlExecutionError('路線名稱驗證失敗', err)
    }
  }

  // 主執行方法：根據 template ID 分派至對應查詢方法
  async execute(template: string, params: Record<string, unknown>): Promise<SqlExecuteResult> {
    if (!SUPPORTED_TEMPLATES.includes(template as SqlTemplate)) {
      throw new SqlExecutionError(`不支援的 SQL 模板：${template}`)
    }

    params = normalizeGradeParams(params)

    try {
      const raw = await this.dispatch(template, params)
      return finalizeSqlResult(raw, params)
    } catch (err) {
      if (err instanceof SqlExecutionError) throw err
      throw new SqlExecutionError(`SQL 執行失敗：${template}`, err)
    }
  }

  private async dispatch(
    template: string,
    params: Record<string, unknown>
  ): Promise<{ rows: Record<string, unknown>[]; template: string }> {
    switch (template) {
      case 'COUNT_ROUTES_AT_CRAG':
        return { rows: await this.countRoutesAtCrag(params), template }
      case 'LIST_ROUTES_BY_CRITERIA':
        return { rows: await this.listRoutesByCriteria(params), template }
      case 'LIST_ROUTES_AT_GRADE':
        return { rows: await this.listRoutesAtGrade(params), template }
      case 'ROUTE_INFO_LOOKUP':
        return { rows: await this.routeInfoLookup(params), template }
      case 'CRAG_INFO_LOOKUP':
        return { rows: await this.cragInfoLookup(params), template }
      case 'RANK_CRAGS_BY_ROUTES':
        return { rows: await this.rankCragsByRoutes(params), template }
      case 'GRADE_DISTRIBUTION':
        return { rows: await this.gradeDistribution(params), template }
      case 'ROUTE_TYPE_DISTRIBUTION':
        return { rows: await this.routeTypeDistribution(params), template }
      case 'ROUTE_FIRST_ASCENT':
        return { rows: await this.routeFirstAscent(params), template }
      case 'LIST_VIDEOS_FOR_ROUTE':
        return { rows: await this.listVideosForRoute(params), template }
      case 'ROUTES_WITH_VIDEOS':
        return { rows: await this.routesWithVideos(params), template }
      case 'MY_ASCENT_COUNT':
        return { rows: await this.myAscentCount(params), template }
      case 'MY_ASCENT_BY_TYPE':
        return { rows: await this.myAscentByType(params), template }
      case 'MY_ASCENT_LIST':
        return { rows: await this.myAscentList(params), template }
      case 'MY_ASCENT_AT_CRAG':
        return { rows: await this.myAscentAtCrag(params), template }
      case 'MY_ASCENT_BY_DATE':
        return { rows: await this.myAscentByDate(params), template }
      case 'MY_HIGHEST_GRADE':
        return { rows: await this.myHighestGrade(params), template }
      case 'MY_RATED_ROUTES':
        return { rows: await this.myRatedRoutes(params), template }
      default:
        throw new SqlExecutionError(`不支援的 SQL 模板：${template}`)
    }
  }

  // Hybrid 候選集查詢（最多 20 條）
  async queryCandidates(
    params: Record<string, unknown>,
    excluded_ids?: string[],
    preferredIds?: string[]
  ): Promise<Record<string, unknown>[]> {
    params = normalizeGradeParams(params)
    try {
      const grade = params.grade as string | undefined
      const gradeMin = params.grade_min as string | undefined
      const gradeMax = params.grade_max as string | undefined
      const routeType = this.normalizeRouteType(params.route_type as string | undefined)

      // 避免未知類型、無效範圍被共用的寬鬆清單查詢忽略。
      if (params.route_type && !routeType) return []
      if (grade && (gradeMin || gradeMax)) return []
      if ((gradeMin && !parseYdsGrade(gradeMin)) || (gradeMax && !parseYdsGrade(gradeMax)))
        return []
      if (grade?.includes('-') && !grade.endsWith('-')) {
        const range = grade.split('-')
        if (range.length !== 2 || !range.every(parseYdsGrade)) return []
      }

      let sql = `SELECT r.id, r.crag_id, r.name, r.grade, r.route_type, r.description, r.bolt_count, r.height, c.name as crag_name, a.name as area_name
                 FROM routes r JOIN crags c ON r.crag_id = c.id LEFT JOIN areas a ON a.id = r.area_id AND a.crag_id = r.crag_id WHERE r.status = 'published'`
      const binds: unknown[] = []

      // 名稱無法解析成 ID 時仍以原始名稱精確比對，不能退化為全站查詢。
      for (const [key, column] of Object.entries({
        crag_id: 'r.crag_id',
        crag_name: 'c.name',
        area_id: 'r.area_id',
        region: 'c.region',
      })) {
        if (params[key]) {
          sql += ` AND ${column} = ?`
          binds.push(params[key])
        }
      }
      if (params.area_name) {
        sql += ' AND r.area_id IN (SELECT id FROM areas WHERE crag_id = r.crag_id AND name = ?)'
        binds.push(params.area_name)
      }
      if (grade && (/^5\.\d$/.test(grade) || grade.endsWith('-'))) {
        // 5.1 不可前綴比對到 5.10，5.10- 也不是開放區間。
        sql += ' AND r.grade = ?'
        binds.push(grade)
      } else {
        const gradeFilter = buildGradeFilter('r.grade', { grade, gradeMin, gradeMax })
        sql += gradeFilter.sql
        binds.push(...gradeFilter.binds)
      }
      // 整級推薦只採用明確標示該級或 a–d 的路線，不能把 5.11? 算進總數。
      const wholeGrade = !!grade && /^5\.1[0-5]$/.test(grade)
      if (wholeGrade) {
        sql += ' AND (r.grade = ? OR lower(r.grade) GLOB ?)'
        binds.push(grade, grade + '[a-d]')
        // 有些舊資料仍沿用改線前的級數，文字已明示難度不確定。
        for (const field of ['r.description', 'r.tips']) {
          sql += ` AND COALESCE(${field}, '') NOT LIKE '%難度未定%'
                   AND COALESCE(${field}, '') NOT LIKE '%難度評級低於%' `
        }
      }
      if (routeType) {
        sql += ' AND r.route_type = ?'
        binds.push(routeType)
      }
      // 推薦候選集：排除封閉 / 資料註明不建議攀登的路線（GT-085 牛仔外角）
      const closure = routeClosureExclusionSql(['r.description', 'r.tips'])
      sql += closure.sql
      binds.push(...closure.binds)
      // 排除已完攀路線（推薦情境）
      if (excluded_ids && excluded_ids.length > 0) {
        sql += ' AND r.id NOT IN (SELECT value FROM json_each(?))'
        binds.push(JSON.stringify(excluded_ids))
      }

      if (preferredIds?.length) binds.push(JSON.stringify(preferredIds))
      const result = await this.db
        .prepare(
          rankCandidatesSql(sql, {
            groupByType: wholeGrade && !routeType && !preferredIds?.length,
            prefer: !!preferredIds?.length,
          })
        )
        .bind(...binds)
        .all<Record<string, unknown>>()
      // SQL 已排除；這裡再用同一份關鍵字擋一次，避免 description 以外的寫法漏網
      return (result.results || []).filter(
        (r) => !detectRouteClosure(typeof r.description === 'string' ? r.description : null)
      )
    } catch (err) {
      throw new SqlExecutionError('候選集查詢失敗', err)
    }
  }

  // 必要參數驗證
  private requireParam(params: Record<string, unknown>, key: string): string {
    const val = params[key]
    if (typeof val !== 'string' || val.trim() === '') {
      throw new SqlExecutionError(`必要參數缺少或無效：${key}`)
    }
    return val
  }

  // 安全數值參數（含上限）
  private safeLimit(
    params: Record<string, unknown>,
    key: string,
    fallback: number,
    max: number
  ): number {
    const raw = params[key]
    if (raw === undefined || raw === null) return fallback
    const n = Number(raw)
    if (!Number.isFinite(n)) return fallback
    return Math.min(Math.max(Math.round(n), 1), max)
  }

  // 判斷是否為基礎難度（如 "5.10"，無 a-d 後綴）→ 需要 LIKE 前綴匹配
  private isBaseGrade(grade: string): boolean {
    return /^5\.\d+$/.test(grade)
  }

  // 參數正規化（未知類型回傳 undefined，不傳入 SQL）
  normalizeRouteType(input: string | undefined): string | undefined {
    if (!input) return undefined
    return ROUTE_TYPE_MAP[input.toLowerCase()]
  }

  normalizeAscentType(input: string | undefined): string | undefined {
    if (!input) return undefined
    return ASCENT_TYPE_MAP[input.toLowerCase()]
  }

  // 日期格式驗證（ISO 8601: YYYY-MM-DD）
  private validateDate(val: string | undefined): string | undefined {
    if (!val) return undefined
    if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      throw new SqlExecutionError(`無效的日期格式：${val}`)
    }
    return val
  }

  // 確保個人模板有 user_id
  private ensureUserId(params: Record<string, unknown>): string {
    const userId = params.user_id as string | undefined
    if (!userId) throw new Error('LOGIN_REQUIRED')
    return userId
  }

  // ========================================
  // 路線查詢模板
  // ========================================

  private async countRoutesAtCrag(
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>[]> {
    const cragId = this.requireParam(params, 'crag_id')
    // 「墾丁有幾條 5.12」「龍洞有幾條 5.11 以上的運攀」要套用難度 / 類型條件，否則會回岩場總數
    const routeType = this.normalizeRouteType(params.route_type as string | undefined)
    const gradeFilter = buildGradeFilter('r.grade', {
      grade: params.grade as string | undefined,
      gradeMin: params.grade_min as string | undefined,
      gradeMax: params.grade_max as string | undefined,
    })
    let sql =
      'SELECT c.name as crag_name, COUNT(r.id) as count FROM crags c LEFT JOIN routes r ON r.crag_id = c.id'
    sql += gradeFilter.sql
    const binds: unknown[] = [...gradeFilter.binds]
    if (routeType) {
      sql += ' AND r.route_type = ?'
      binds.push(routeType)
    }
    sql += ' WHERE c.id = ? GROUP BY c.id'
    binds.push(cragId)
    const result = await this.db
      .prepare(sql)
      .bind(...binds)
      .all<Record<string, unknown>>()
    return result.results || []
  }

  private async listRoutesByCriteria(
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>[]> {
    const cragId = this.requireParam(params, 'crag_id')
    const gradeMin = params.grade_min as string | undefined
    const gradeMax = params.grade_max as string | undefined
    const grade = params.grade as string | undefined
    const routeType = this.normalizeRouteType(params.route_type as string | undefined)
    const limit = this.safeLimit(params, 'limit', 50, 50)

    // COUNT(*) OVER() 在 LIMIT 之前算，拿到符合條件的真實總數（GT-019：LIMIT 10 被說成「共 10 條」）
    let sql =
      'SELECT r.id, r.crag_id, r.name, r.grade, r.route_type, r.description, r.tips, r.bolt_count, r.height, c.name as crag_name, a.name as area_name, COUNT(*) OVER() AS total_count FROM routes r JOIN crags c ON r.crag_id = c.id LEFT JOIN areas a ON r.area_id = a.id WHERE r.crag_id = ?'
    const binds: unknown[] = [cragId]

    const gradeFilter = buildGradeFilter('r.grade', { grade, gradeMin, gradeMax })
    sql += gradeFilter.sql
    binds.push(...gradeFilter.binds)
    if (routeType) {
      sql += ' AND r.route_type = ?'
      binds.push(routeType)
    }

    sql += ` ORDER BY ${gradeOrderSql('r.grade', normalizeGradeSort(params.sort))}, r.name ASC LIMIT ?`
    binds.push(limit)
    const result = await this.db
      .prepare(sql)
      .bind(...binds)
      .all<Record<string, unknown>>()
    return result.results || []
  }

  private async listRoutesAtGrade(
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>[]> {
    const cragId = this.requireParam(params, 'crag_id')
    const grade = this.requireParam(params, 'grade')
    const limit = this.safeLimit(params, 'limit', 50, 50)
    // 基礎難度（如 "5.10"）→ LIKE 前綴匹配；精確難度（如 "5.10a"）→ 完全匹配
    const gradeCondition = this.isBaseGrade(grade) ? 'grade LIKE ?' : 'grade = ?'
    const gradeParam = this.isBaseGrade(grade) ? `${grade}%` : grade
    const result = await this.db
      .prepare(
        `SELECT r.id, r.crag_id, r.name, r.grade, r.route_type, r.description, r.tips, r.bolt_count, r.height, c.name as crag_name, a.name as area_name, COUNT(*) OVER() AS total_count FROM routes r JOIN crags c ON r.crag_id = c.id LEFT JOIN areas a ON r.area_id = a.id WHERE r.crag_id = ? AND r.${gradeCondition} ORDER BY ${gradeOrderSql('r.grade', normalizeGradeSort(params.sort))}, r.name ASC LIMIT ?`
      )
      .bind(cragId, gradeParam, limit)
      .all<Record<string, unknown>>()
    return result.results || []
  }

  private async routeInfoLookup(
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>[]> {
    const routeId = this.requireParam(params, 'route_id')
    const result = await this.db
      .prepare(
        'SELECT r.id, r.crag_id, r.name, r.grade, r.bolt_count, r.height, r.route_type, r.description, r.tips, r.first_ascent, c.name as crag_name FROM routes r JOIN crags c ON r.crag_id = c.id WHERE r.id = ?'
      )
      .bind(routeId)
      .all<Record<string, unknown>>()
    return result.results || []
  }

  private async cragInfoLookup(
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>[]> {
    const cragId = this.requireParam(params, 'crag_id')

    // 同時查岩場資訊和區域數量
    const [cragResult, areaResult] = await Promise.all([
      this.db
        .prepare(
          'SELECT id, name, region, description, climbing_types, difficulty_range, route_count, bolt_count, rock_type, best_seasons, access_info FROM crags WHERE id = ?'
        )
        .bind(cragId)
        .all<Record<string, unknown>>(),
      this.db
        .prepare('SELECT COUNT(*) as area_count FROM areas WHERE crag_id = ?')
        .bind(cragId)
        .all<Record<string, unknown>>(),
    ])

    const crag = cragResult.results?.[0]
    if (!crag) return []
    const areaCount = (areaResult.results?.[0] as { area_count: number })?.area_count ?? 0

    return [{ ...crag, area_count: areaCount }]
  }

  private async rankCragsByRoutes(
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>[]> {
    const limit = this.safeLimit(params, 'limit', 5, 20)
    // 「各岩場 5.11 以上的路線數量」：難度 / 類型條件放在 JOIN ON，沒有符合路線的岩場仍列出 0
    const routeType = this.normalizeRouteType(params.route_type as string | undefined)
    const gradeFilter = buildGradeFilter('r.grade', {
      grade: params.grade as string | undefined,
      gradeMin: params.grade_min as string | undefined,
      gradeMax: params.grade_max as string | undefined,
    })
    let sql =
      'SELECT c.id, c.name, c.region, COUNT(r.id) as route_count FROM crags c LEFT JOIN routes r ON c.id = r.crag_id'
    sql += gradeFilter.sql
    const binds: unknown[] = [...gradeFilter.binds]
    if (routeType) {
      sql += ' AND r.route_type = ?'
      binds.push(routeType)
    }
    sql += ' GROUP BY c.id ORDER BY route_count DESC LIMIT ?'
    binds.push(limit)
    const result = await this.db
      .prepare(sql)
      .bind(...binds)
      .all<Record<string, unknown>>()
    return result.results || []
  }

  // 一次取回問題中各岩場的分布。未標級的路線仍計入總數，與單岩場統計一致。
  async gradeDistributions(cragIds: string[]) {
    const result = await this.db
      .prepare(
        `SELECT crag_id, grade, COUNT(*) AS count
       FROM routes WHERE crag_id IN (SELECT value FROM json_each(?))
       GROUP BY crag_id, grade ORDER BY ${gradeOrderSql('grade')}, grade`
      )
      .bind(JSON.stringify(cragIds))
      .all<{ crag_id: string; grade: string | null; count: number }>()
    return result.results
  }

  private async gradeDistribution(
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>[]> {
    const cragId = this.requireParam(params, 'crag_id')
    const [totalResult, gradeResult] = await Promise.all([
      this.db
        .prepare('SELECT COUNT(*) as total FROM routes WHERE crag_id = ?')
        .bind(cragId)
        .all<{ total: number }>(),
      this.db
        .prepare(
          `SELECT grade, COUNT(*) as count FROM routes WHERE crag_id = ? AND grade IS NOT NULL GROUP BY grade ORDER BY ${gradeOrderSql('grade')}, grade ASC`
        )
        .bind(cragId)
        .all<Record<string, unknown>>(),
    ])
    const total = totalResult.results?.[0]?.total ?? 0
    const graded = gradeResult.results || []
    const gradedCount = graded.reduce((sum, r) => sum + (Number(r.count) || 0), 0)
    const ungraded = total - gradedCount
    const meta: Record<string, unknown> = { _summary: `共 ${total} 條路線` }
    if (ungraded > 0) meta._ungraded = `${ungraded} 條未標記難度`
    return [meta, ...graded]
  }

  private async routeTypeDistribution(
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>[]> {
    const cragId = this.requireParam(params, 'crag_id')
    const result = await this.db
      .prepare(
        'SELECT route_type, COUNT(*) as count FROM routes WHERE crag_id = ? AND route_type IS NOT NULL GROUP BY route_type ORDER BY count DESC'
      )
      .bind(cragId)
      .all<Record<string, unknown>>()
    return result.results || []
  }

  private async routeFirstAscent(
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>[]> {
    const routeId = this.requireParam(params, 'route_id')
    const result = await this.db
      .prepare('SELECT id, crag_id, name, grade, first_ascent FROM routes WHERE id = ?')
      .bind(routeId)
      .all<Record<string, unknown>>()
    return result.results || []
  }

  // ========================================
  // 影片查詢模板
  // ========================================

  private async listVideosForRoute(
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>[]> {
    const routeId = this.requireParam(params, 'route_id')
    const result = await this.db
      .prepare(
        'SELECT v.id, v.title, v.youtube_id, v.thumbnail_url FROM videos v JOIN route_videos rv ON v.id = rv.video_id JOIN routes r ON rv.route_id = r.id WHERE r.id = ? ORDER BY rv.sort_order ASC'
      )
      .bind(routeId)
      .all<Record<string, unknown>>()
    return result.results || []
  }

  private async routesWithVideos(
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>[]> {
    const cragId = this.requireParam(params, 'crag_id')
    const limit = this.safeLimit(params, 'limit', 50, 50)
    const routeType = this.normalizeRouteType(params.route_type as string | undefined)
    if (params.route_type && !routeType) return []
    const grade = params.grade as string | undefined
    const gradeMin = params.grade_min as string | undefined
    const gradeMax = params.grade_max as string | undefined
    if ((gradeMin && !parseYdsGrade(gradeMin)) || (gradeMax && !parseYdsGrade(gradeMax))) return []
    const grades =
      grade && /^5\.\d$/.test(grade)
        ? { sql: ' AND r.grade = ?', binds: [grade] }
        : buildGradeFilter('r.grade', { grade, gradeMin, gradeMax })
    const closure = routeClosureExclusionSql(['r.description', 'r.tips'])
    const binds = [cragId, ...grades.binds, ...closure.binds]
    let extra = ''
    for (const [field, value] of [
      ['r.route_type', routeType],
      ['r.area_id', params.area_id],
      ['a.name', params.area_name],
    ]) {
      if (!value) continue
      extra += ` AND ${field} = ?`
      binds.push(value)
    }
    if (Array.isArray(params.excluded_ids) && params.excluded_ids.length) {
      extra += ' AND r.id NOT IN (SELECT value FROM json_each(?))'
      binds.push(JSON.stringify(params.excluded_ids))
    }
    let priority = ''
    if (Array.isArray(params.preferred_ids) && params.preferred_ids.length) {
      priority = 'CASE WHEN id IN (SELECT value FROM json_each(?)) THEN 0 ELSE 1 END, '
      binds.push(JSON.stringify(params.preferred_ids))
    }
    // 先依路線取最新可用影片，再排序與截斷，避免同一條路線占去多個名額。
    const result = await this.db
      .prepare(
        `WITH clips AS (
          SELECT r.id, r.crag_id, r.name, r.grade, r.route_type, r.description, r.tips,
                 c.name AS crag_name, a.name AS area_name, r.height, v.youtube_id,
                 COUNT(*) OVER (PARTITION BY r.id) AS video_count,
                 ROW_NUMBER() OVER (PARTITION BY r.id ORDER BY COALESCE(v.published_at, rv.created_at) DESC, rv.id) AS position
          FROM routes r JOIN crags c ON c.id = r.crag_id LEFT JOIN areas a ON a.id = r.area_id
          JOIN route_videos rv ON r.id = rv.route_id JOIN videos v ON v.id = rv.video_id
          WHERE r.crag_id = ? AND r.status = 'published' AND ${VALID_YOUTUBE_ID_SQL}
          ${grades.sql} ${closure.sql} ${extra}
        )
        SELECT id, crag_id, name, grade, route_type, description, tips, crag_name, area_name, height,
               youtube_id, video_count, COUNT(*) OVER() AS total_count
        FROM clips WHERE position = 1
        ORDER BY ${priority}${gradeOrderSql('grade', normalizeGradeSort(params.sort))}, name, id LIMIT ?`
      )
      .bind(...binds, limit)
      .all<Record<string, unknown>>()
    return result.results || []
  }

  // ========================================
  // 個人完攀模板
  // ========================================

  private async myAscentCount(params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const userId = this.ensureUserId(params)
    const result = await this.db
      .prepare('SELECT COUNT(*) as count FROM user_route_ascents WHERE user_id = ?')
      .bind(userId)
      .all<Record<string, unknown>>()
    return result.results || []
  }

  private async myAscentByType(
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>[]> {
    const userId = this.ensureUserId(params)
    const ascentType = this.normalizeAscentType(params.ascent_type as string | undefined)
    if (!ascentType) {
      // 若未指定類型，回傳各類型統計
      const result = await this.db
        .prepare(
          'SELECT ascent_type, COUNT(*) as count FROM user_route_ascents WHERE user_id = ? GROUP BY ascent_type ORDER BY count DESC'
        )
        .bind(userId)
        .all<Record<string, unknown>>()
      return result.results || []
    }
    const result = await this.db
      .prepare(
        'SELECT COUNT(*) as count FROM user_route_ascents WHERE user_id = ? AND ascent_type = ?'
      )
      .bind(userId, ascentType)
      .all<Record<string, unknown>>()
    return result.results || []
  }

  private async myAscentList(params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const userId = this.ensureUserId(params)
    const limit = this.safeLimit(params, 'limit', 20, 50)
    const result = await this.db
      .prepare(
        'SELECT r.id, r.crag_id, r.name, r.grade, r.route_type, r.height, ura.ascent_type, ura.ascent_date, ura.rating, c.name as crag_name FROM user_route_ascents ura JOIN routes r ON ura.route_id = r.id JOIN crags c ON r.crag_id = c.id WHERE ura.user_id = ? ORDER BY ura.ascent_date DESC LIMIT ?'
      )
      .bind(userId, limit)
      .all<Record<string, unknown>>()
    return result.results || []
  }

  private async myAscentAtCrag(
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>[]> {
    const userId = this.ensureUserId(params)
    const cragId = this.requireParam(params, 'crag_id')
    const result = await this.db
      .prepare(
        'SELECT r.id, r.crag_id, r.name, r.grade, r.route_type, r.height, ura.ascent_type, ura.ascent_date, ura.rating FROM user_route_ascents ura JOIN routes r ON ura.route_id = r.id WHERE ura.user_id = ? AND r.crag_id = ? ORDER BY ura.ascent_date DESC'
      )
      .bind(userId, cragId)
      .all<Record<string, unknown>>()
    return result.results || []
  }

  private async myAscentByDate(
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>[]> {
    const userId = this.ensureUserId(params)
    const dateFrom = this.validateDate(params.date_from as string | undefined)
    const dateTo = this.validateDate(params.date_to as string | undefined)

    let sql =
      'SELECT r.id, r.crag_id, r.name, r.grade, r.route_type, r.height, ura.ascent_type, ura.ascent_date, c.name as crag_name FROM user_route_ascents ura JOIN routes r ON ura.route_id = r.id JOIN crags c ON r.crag_id = c.id WHERE ura.user_id = ?'
    const binds: unknown[] = [userId]

    if (dateFrom) {
      sql += ' AND ura.ascent_date >= ?'
      binds.push(dateFrom)
    }
    if (dateTo) {
      sql += ' AND ura.ascent_date <= ?'
      binds.push(dateTo)
    }

    sql += ' ORDER BY ura.ascent_date DESC LIMIT 50'
    const result = await this.db
      .prepare(sql)
      .bind(...binds)
      .all<Record<string, unknown>>()
    return result.results || []
  }

  private async myHighestGrade(
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>[]> {
    const userId = this.ensureUserId(params)
    const result = await this.db
      .prepare(
        'SELECT r.id, r.crag_id, r.name, r.grade, r.route_type, r.height, ura.ascent_type, ura.ascent_date, c.name as crag_name FROM user_route_ascents ura JOIN routes r ON ura.route_id = r.id JOIN crags c ON r.crag_id = c.id WHERE ura.user_id = ? AND r.grade IS NOT NULL ORDER BY ' +
          gradeOrderSql('r.grade', 'desc') +
          ' LIMIT 1'
      )
      .bind(userId)
      .all<Record<string, unknown>>()
    return result.results || []
  }

  private async myRatedRoutes(params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const userId = this.ensureUserId(params)
    const rawRating = params.rating
    const rating = rawRating !== undefined && rawRating !== null ? Number(rawRating) : undefined

    let sql =
      'SELECT r.id, r.crag_id, r.name, r.grade, r.route_type, r.height, ura.rating, ura.ascent_date, c.name as crag_name FROM user_route_ascents ura JOIN routes r ON ura.route_id = r.id JOIN crags c ON r.crag_id = c.id WHERE ura.user_id = ? AND ura.rating IS NOT NULL'
    const binds: unknown[] = [userId]

    if (rating !== undefined) {
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        throw new SqlExecutionError(`無效的評分值：${rating}`)
      }
      sql += ' AND ura.rating = ?'
      binds.push(rating)
    }

    sql += ' ORDER BY ura.rating DESC, ura.ascent_date DESC LIMIT 20'
    const result = await this.db
      .prepare(sql)
      .bind(...binds)
      .all<Record<string, unknown>>()
    return result.results || []
  }

  // 檢查模板是否支援
  static isSupported(template: string): boolean {
    return SUPPORTED_TEMPLATES.includes(template as SqlTemplate)
  }

  // 檢查是否為個人完攀模板
  static isPersonalTemplate(template: string): boolean {
    return template.startsWith('MY_')
  }

  // 需要路線名稱驗證的模板
  static requiresRouteValidation(template: string): boolean {
    return ['ROUTE_INFO_LOOKUP', 'LIST_VIDEOS_FOR_ROUTE', 'ROUTE_FIRST_ASCENT'].includes(template)
  }
}

export interface SqlExecuteResult {
  rows: Record<string, unknown>[]
  template: string
  /** 清單模板：LIMIT 之前符合條件的真實總數（rows.length 只是截斷後的筆數） */
  total?: number
  /** 清單模板的難度排序方向 */
  sort?: 'asc' | 'desc'
}

const LIST_TEMPLATES = new Set([
  'LIST_ROUTES_BY_CRITERIA',
  'LIST_ROUTES_AT_GRADE',
  'ROUTES_WITH_VIDEOS',
])

// 統一後處理：
// 1. 清單模板把 total_count（COUNT(*) OVER()）拿出來放到 total，不留在每一列
// 2. 有 description / tips 的路線列標上 route_status（封閉 / 不建議攀登），tips 只用來判斷不外露
//    （清單組答案會拿掉 description，沒有這個欄位模型就看不到「路線封閉」）
export function finalizeSqlResult(
  raw: { rows: Record<string, unknown>[]; template: string },
  params: Record<string, unknown> = {}
): SqlExecuteResult {
  const isList = LIST_TEMPLATES.has(raw.template)
  let total: number | undefined
  const rows = raw.rows.map((row) => {
    const { total_count, tips, ...rest } = row
    if (isList && total === undefined && total_count !== undefined && total_count !== null) {
      const n = Number(total_count)
      if (Number.isFinite(n)) total = n
    }
    if ('description' in row || 'tips' in row) {
      const status = detectRouteClosure(
        typeof row.description === 'string' ? row.description : null,
        typeof tips === 'string' ? tips : null
      )
      if (status) return { ...rest, route_status: ROUTE_CLOSURE_LABELS[status] }
    }
    return rest
  })
  const result: SqlExecuteResult = { rows, template: raw.template }
  if (isList) {
    result.total = total ?? rows.length
    result.sort = normalizeGradeSort(params.sort)
  }
  return result
}
