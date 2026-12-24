import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { buildSqlResultHeader, formatSqlFallback, formatSqlRowForLLM } from '../../core/documents'
import {
  detectRouteClosure,
  isRecommendationQuery,
  routeClosureExclusionSql,
} from '../../core/route-closure'
import { applyGradeSortIntent, inferGradeSort } from '../grade-order'
import { TextToSqlService } from '../text-to-sql'

// v2026.12.0 rc2 發版關卡的三個阻擋項，用真的 SQLite 跑模板 SQL（D1 也是 SQLite）
// - GT-085：推薦龍洞 5.10 運攀，回答推薦了已封閉的「牛仔外角」
// - GT-019：清單 LIMIT 10，回答說「共 10 條」，實際 58 條
// - GT-078：壽山最難的路線答成 5.10b（字典序排序 + LIMIT），實際是 Y2K出差 5.13a

// 以下描述逐字取自正式站 routes.description / routes.tips
const CLOSED_DESC = '路線上方於2016/06/04發生大規模落石，固定點已不存在，路線封閉'
const AVOID_DESC = '路線右側於2016/06/04發生大規模落石，建議不要攀登'
const OLD_BOLT_DESC = '路線上有⽼舊Bolt，請勿使⽤'
const DETOUR_DESC =
  '原路線從 <牛仔小丑> 橫渡到 <地下室角落>，惟因2016/06/04落石事件，建議改由 <新法拉利起攀>'

function makeD1() {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(`
    CREATE TABLE crags (id TEXT PRIMARY KEY, name TEXT, region TEXT);
    CREATE TABLE areas (id TEXT PRIMARY KEY, crag_id TEXT, name TEXT);
    CREATE TABLE routes (
      id TEXT PRIMARY KEY, crag_id TEXT, name TEXT, grade TEXT, route_type TEXT,
      description TEXT, tips TEXT, bolt_count INTEGER, height INTEGER, area_id TEXT,
      first_ascent TEXT, status TEXT DEFAULT 'published'
    );
    CREATE TABLE route_videos (id TEXT PRIMARY KEY, route_id TEXT, video_id TEXT, sort_order INTEGER, created_at TEXT);
    CREATE TABLE videos (id TEXT PRIMARY KEY, youtube_id TEXT, published_at TEXT);
    INSERT INTO videos VALUES ('v1', 'clip', '2026-01-01');
  `)
  const crag = sqlite.prepare('INSERT INTO crags VALUES (?, ?, ?)')
  crag.run('shoushan', '壽山', '南部')
  crag.run('longdong', '龍洞', '北部')
  const route = sqlite.prepare(
    'INSERT INTO routes (id, crag_id, name, grade, route_type, description, tips) VALUES (?, ?, ?, ?, ?, ?, ?)'
  )
  // 壽山：12 條，字典序最前面的是 5.10a / 5.10b，數值最難的是 5.13a
  const shoushan: Array<[string, string]> = [
    ['飛天婢女', '5.10b'],
    ['左青龍', '5.10b'],
    ['中秋節', '5.10b'],
    ['鹹酥雞', '5.10b'],
    ['Prada', '5.10b'],
    ['小試身手', '5.10a'],
    ['入門一', '5.6'],
    ['入門二', '5.9'],
    ['Blood Pinky', '5.12d'],
    ['Y2K出差', '5.13a'],
    ['中間值', '5.11c'],
    ['未定級', '5.??'],
  ]
  shoushan.forEach(([name, grade], i) => {
    route.run(`SS-${i}`, 'shoushan', name, grade, 'sport', null, null)
  })
  route.run('LD-67', 'longdong', '牛仔外角', '5.10a', 'sport', CLOSED_DESC, null)
  route.run('LD-66', 'longdong', '就是5點13', '5.10b', 'sport', AVOID_DESC, null)
  route.run('LD-1', 'longdong', '風平浪靜', '5.10a', 'sport', '攀登時需避免使用內角裂隙', null)
  route.run('LD-2', 'longdong', '我來了', '5.10a', 'sport', OLD_BOLT_DESC, null)
  route.run('LD-3', 'longdong', '橫渡地下室', '5.10c', 'sport', DETOUR_DESC, null)
  route.run('LD-4', 'longdong', '南天門', '5.10a', 'sport', '寬縫路線', '請別爬，落石多')
  route.run('LD-5', 'longdong', '沒有描述', '5.10d', 'sport', null, null)

  sqlite.exec("INSERT INTO route_videos VALUES ('rv-1','LD-1','v1',1,NULL)")

  // 最小 D1 介面：prepare().bind().all() / first()
  const db = {
    prepare(sql: string) {
      return {
        bind(...binds: unknown[]) {
          const stmt = sqlite.prepare(sql)
          const args = binds as Array<string | number | null>
          return {
            all: async () => ({ results: stmt.all(...args) as Record<string, unknown>[] }),
            first: async () => (stmt.get(...args) as Record<string, unknown>) ?? null,
          }
        },
      }
    },
  } as unknown as D1Database
  return new TextToSqlService(db)
}

describe('GT-078：壽山最難的路線（數值難度排序）', () => {
  it('「最難」問題的清單依數值難度由高到低，第一筆是 5.13a', async () => {
    const svc = makeD1()
    const { template, params } = applyGradeSortIntent(
      'LIST_ROUTES_BY_CRITERIA',
      { crag_id: 'shoushan', limit: 10 },
      '壽山最難的路線是哪一條？'
    )
    const result = await svc.execute(template, params)
    expect(result.rows[0]).toMatchObject({ name: 'Y2K出差', grade: '5.13a' })
    expect(result.rows[1]).toMatchObject({ name: 'Blood Pinky', grade: '5.12d' })
    expect(result.sort).toBe('desc')
  })

  it('一般清單也用數值排序：5.6 < 5.9 < 5.10a，不再是字典序', async () => {
    const svc = makeD1()
    const result = await svc.execute('LIST_ROUTES_BY_CRITERIA', { crag_id: 'shoushan', limit: 50 })
    const grades = result.rows.map((r) => r.grade)
    expect(grades.slice(0, 4)).toEqual(['5.6', '5.9', '5.10a', '5.10b'])
    expect(grades.indexOf('5.13a')).toBe(grades.length - 2)
    // 非 YDS 放最後
    expect(grades.at(-1)).toBe('5.??')
  })

  it('被分到 GRADE_DISTRIBUTION 的「最難的路線」改走清單模板', () => {
    expect(
      applyGradeSortIntent('GRADE_DISTRIBUTION', { crag_name: '壽山' }, '壽山最難的路線是哪一條？')
    ).toEqual({ template: 'LIST_ROUTES_BY_CRITERIA', params: { crag_name: '壽山', sort: 'desc' } })
    // 問分佈本身不改
    expect(
      applyGradeSortIntent('GRADE_DISTRIBUTION', { crag_name: '壽山' }, '壽山各難度分佈').template
    ).toBe('GRADE_DISTRIBUTION')
    // 有指定路線名稱的單條查詢不改
    expect(
      applyGradeSortIntent(
        'ROUTE_INFO_LOOKUP',
        { crag_name: '壽山', route_name: 'Y2K出差' },
        'Y2K出差是壽山最難的路線嗎'
      ).template
    ).toBe('ROUTE_INFO_LOOKUP')
  })

  it('inferGradeSort 判斷最難 / 最簡單', () => {
    expect(inferGradeSort('壽山最難的路線是哪一條？')).toBe('desc')
    expect(inferGradeSort('龍洞難度最高的路線')).toBe('desc')
    expect(inferGradeSort('關子嶺最簡單的路線')).toBe('asc')
    expect(inferGradeSort('龍洞有哪些 5.10 的路線')).toBeUndefined()
  })
})

describe('GT-019：清單 LIMIT 截斷要帶真實總數', () => {
  it('LIST_ROUTES_BY_CRITERIA 回傳 LIMIT 前的總數，列裡不留 total_count', async () => {
    const svc = makeD1()
    const result = await svc.execute('LIST_ROUTES_BY_CRITERIA', { crag_id: 'shoushan', limit: 10 })
    expect(result.rows).toHaveLength(10)
    expect(result.total).toBe(12)
    expect(result.rows.every((r) => !('total_count' in r) && !('tips' in r))).toBe(true)
  })

  it('LIST_ROUTES_AT_GRADE 也帶總數', async () => {
    const svc = makeD1()
    const result = await svc.execute('LIST_ROUTES_AT_GRADE', {
      crag_id: 'shoushan',
      grade: '5.10',
      limit: 3,
    })
    expect(result.rows).toHaveLength(3)
    expect(result.total).toBe(6)
  })

  it('組答案資料第一行寫明「共 N 條，以下只列出前 K 條」', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ name: `R${i}`, grade: '5.11a' }))
    const header = buildSqlResultHeader({
      template: 'LIST_ROUTES_BY_CRITERIA',
      rows,
      meta: { total: 58, sort: 'asc' },
    })
    expect(header).toContain('共 58 條，以下只列出前 10 條')
    expect(header).toContain('不可把 10 當成總數')
  })

  it('沒截斷時說全部列出', () => {
    const header = buildSqlResultHeader({
      template: 'LIST_ROUTES_BY_CRITERIA',
      rows: [{ name: 'A' }, { name: 'B' }],
      meta: { total: 2 },
    })
    expect(header).toContain('共 2 條，以下全部列出')
  })

  it('formatSqlFallback 用真實總數，不再說「共有 10 條」', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({
      name: `R${i}`,
      grade: '5.11a',
      route_type: 'sport',
    }))
    const out = formatSqlFallback(rows, 'LIST_ROUTES_BY_CRITERIA', { total: 58 })
    expect(out.startsWith('共有 58 條路線，以下列出前 10 條')).toBe(true)
    expect(out).not.toContain('共有 10 條')
  })
})

describe('GT-036 / GT-072：排名數量已套用條件，不可再補數字', () => {
  it('RANK_CRAGS_BY_ROUTES 的摘要寫出已套用的條件', () => {
    const header = buildSqlResultHeader({
      template: 'RANK_CRAGS_BY_ROUTES',
      rows: [{ name: '龍洞', route_count: 243 }],
      params: { grade_min: '5.11' },
    })
    expect(header).toContain('難度 5.11 以上')
    expect(header).toContain('不是岩場的全部路線數')
    expect(header).toContain('不可另外推算')
  })
})

describe('GT-085：封閉路線不可推薦', () => {
  it('detectRouteClosure 依正式站文字判斷', () => {
    expect(detectRouteClosure(CLOSED_DESC)).toBe('closed')
    expect(detectRouteClosure(AVOID_DESC)).toBe('not_recommended')
    expect(detectRouteClosure('2019/05/12通報：路線上方落石風險高，建議勿攀登')).toBe(
      'not_recommended'
    )
    expect(detectRouteClosure('寬縫路線', '請別爬，落石多')).toBe('not_recommended')
    // 舊 bolt 請勿使用、改道建議、一般落石描述都不算封閉
    expect(detectRouteClosure(OLD_BOLT_DESC)).toBeNull()
    expect(detectRouteClosure(DETOUR_DESC)).toBeNull()
    expect(detectRouteClosure('路線右側於2016/06/04發生大規模落石')).toBeNull()
    expect(detectRouteClosure(null, undefined, '')).toBeNull()
  })

  it('hybrid 候選集排除封閉與不建議攀登的路線，保留其他', async () => {
    const svc = makeD1()
    const rows = await svc.queryCandidates({
      crag_id: 'longdong',
      grade: '5.10',
      route_type: 'sport',
    })
    const names = rows.map((r) => r.name)
    expect(names).not.toContain('牛仔外角')
    expect(names).not.toContain('就是5點13')
    expect(names).not.toContain('南天門')
    expect(names).toEqual(expect.arrayContaining(['風平浪靜', '我來了', '橫渡地下室', '沒有描述']))
  })

  it('清單模板保留封閉路線但標上 route_status，拿掉 description 後模型仍看得到', async () => {
    const svc = makeD1()
    const result = await svc.execute('LIST_ROUTES_BY_CRITERIA', {
      crag_id: 'longdong',
      grade: '5.10',
      limit: 50,
    })
    const cowboy = result.rows.find((r) => r.name === '牛仔外角')
    expect(cowboy?.route_status).toBe('已封閉，不可攀登')
    const { description: _d, ...listRow } = cowboy as Record<string, unknown>
    expect(formatSqlRowForLLM(listRow)).toContain('路線狀態：已封閉，不可攀登')
    expect(result.rows.find((r) => r.name === '南天門')?.route_status).toBe('資料註明不建議攀登')
    expect(result.rows.find((r) => r.name === '風平浪靜')?.route_status).toBeUndefined()
    const header = buildSqlResultHeader({
      template: 'LIST_ROUTES_BY_CRITERIA',
      rows: result.rows,
      meta: { total: result.total },
    })
    expect(header).toContain('不可推薦或描述為可攀登')
    expect(formatSqlFallback(result.rows, 'LIST_ROUTES_BY_CRITERIA')).toContain(
      '牛仔外角 (5.10a) (運攀) 【已封閉，不可攀登】'
    )
  })

  it('routeClosureExclusionSql 對 NULL 欄位不會把整列濾掉', () => {
    const frag = routeClosureExclusionSql(['r.description'])
    expect(frag.sql).toContain("COALESCE(r.description, '') LIKE ?")
    expect(frag.binds).toContain('%路線封閉%')
  })

  it('isRecommendationQuery', () => {
    expect(isRecommendationQuery('推薦我龍洞 5.10 左右的運攀路線')).toBe(true)
    expect(isRecommendationQuery('適合初學者的路線')).toBe(true)
    expect(isRecommendationQuery('牛仔外角現在狀況如何')).toBe(false)
  })
})

it.each([
  'ROUTES_WITH_VIDEOS',
  'ROUTE_INFO_LOOKUP',
  'ROUTE_FIRST_ASCENT',
])('%s 回傳路線與岩場 ID，但不洩漏到模型文字', async (template) => {
  const svc = makeD1()
  const result = await svc.execute(template, { crag_id: 'longdong', route_id: 'LD-1' })
  expect(result.rows[0]).toMatchObject({ id: 'LD-1', crag_id: 'longdong', name: '風平浪靜' })
  expect(formatSqlRowForLLM(result.rows[0])).not.toMatch(/LD-1|longdong/)
})
