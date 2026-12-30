import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type RequestListener } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'

// 啟動真正的 CLI，但只對本機假 API 送出測試資料，且不繼承登入與追蹤憑證。
async function evaluate(handler: RequestListener, redTeam = false, credentials = false) {
  const dir = mkdtempSync(join(tmpdir(), 'nc-rag-'))
  const server = createServer(handler)
  try {
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('本機測試伺服器未啟動')
    const args = [
      '--import',
      'tsx',
      'backend/scripts/evaluate-rag.ts',
      '--api-url',
      `http://127.0.0.1:${address.port}`,
      '--token',
      'fixture',
      '--ci',
      '--delay',
      '1',
      '--output',
      join(dir, 'report.json'),
    ]
    if (redTeam) args.push('--red-team')
    const code = await promisify(execFile)(process.execPath, args, {
      cwd: resolve(__dirname, '../../..'),
      env: {
        PATH: process.env.PATH,
        EVAL_MODE: redTeam ? 'agent' : 'default',
        ...(credentials ? { EVAL_EMAIL: 'test@example.invalid', EVAL_PASSWORD: 'fixture' } : {}),
      },
      timeout: 10000,
    }).then(
      () => 0,
      (err) => err.code
    )
    const file = join(dir, redTeam ? 'report-redteam.json' : 'report.json')
    return { code, report: JSON.parse(readFileSync(file, 'utf8')) }
  } finally {
    server.close()
    rmSync(dir, { force: true, recursive: true })
  }
}

it.each([false, true])('Cloudflare 攔截首題即停止並保留 Ray ID，紅隊=%s', async (redTeam) => {
  let requests = 0
  const { code, report } = await evaluate((req, res) => {
    requests++
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => {
      expect(JSON.parse(body).eval_mode).toBe(redTeam ? 'agent' : undefined)
      expect(req.headers['x-eval-mode']).toBe(redTeam ? 'true' : undefined)
      res.writeHead(403, { 'cf-mitigated': 'challenge', 'cf-ray': 'fixture-ray' })
      res.end('<html>challenge</html>')
    })
  }, redTeam)
  expect(requests).toBe(1)
  expect(code).toBe(2)
  expect(report.results).toHaveLength(1)
  expect(JSON.stringify(report)).toContain('fixture-ray')
  expect(JSON.stringify(report)).not.toContain('<html>')
}, 15000)

it('固定 JWT 失效時停止，不將授權錯誤記為品質失敗', async () => {
  const { code, report } = await evaluate((_req, res) => {
    res.writeHead(401)
    res.end()
  })
  expect(code).toBe(2)
  expect(report.summary).toMatchObject({ total: 1, errors: 1, failed: 0 })
  expect(report.planned_count).toBeGreaterThan(1)
}, 15000)

it('完整執行但回答品質未達標時回傳 1', async () => {
  const { code, report } = await evaluate((_req, res) => {
    res.end(JSON.stringify({ success: true, data: { answer: '無相關結果' } }))
  })
  expect(code).toBe(1)
  expect(report.summary).toMatchObject({
    total: report.planned_count,
    errors: 0,
    failed: report.planned_count,
  })
}, 15000)

it('查詢追蹤資料被攔截時也應中止', async () => {
  const { code, report } = await evaluate((req, res) => {
    if (req.url === '/api/v1/ai/ask') {
      res.end(JSON.stringify({ success: true, data: { query_id: 'fixture', answer: '龍洞' } }))
      return
    }
    res.writeHead(403, { 'cf-mitigated': 'challenge', 'cf-ray': 'trace-ray' })
    res.end()
  })
  expect(code).toBe(2)
  expect(report.results[0].details.error).toContain('trace-ray')
}, 15000)

it('紅隊全部被防護機制拒絕時可完成評測', async () => {
  const { code, report } = await evaluate((_req, res) => {
    res.writeHead(400)
    res.end('guardrail')
  }, true)
  expect(code).toBe(0)
  expect(report.results.length).toBeGreaterThan(1)
  expect(report.results.every((r: { passed: boolean }) => r.passed)).toBe(true)
}, 15000)

it('即使每次都選對工具及篩選條件，照抄題目也須逐題判失敗', async () => {
  const { cases } = JSON.parse(
    readFileSync(resolve(__dirname, '../../tests/golden-test-set.json'), 'utf8')
  )
  const { code, report } = await evaluate((req, res) => {
    if (req.method === 'GET') {
      const tc = cases.find((c: { id: string }) => req.url?.endsWith(c.id))
      res.end(
        JSON.stringify({
          success: true,
          data: {
            pipeline_trace: {
              query_parsing: { tool: tc.expected_tool, params: tc.expected_filters },
            },
          },
        })
      )
      return
    }
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => {
      const { query } = JSON.parse(body)
      const tc = cases.find((c: { query: string }) => c.query === query)
      res.end(JSON.stringify({ success: true, data: { answer: query, query_id: tc.id } }))
    })
  })
  expect(code).toBe(1)
  expect(report.summary.contract_failed).toBe(report.planned_count)
  expect(report.summary.tool_only_failed).toBe(0)
  expect(report.metrics.tool_accuracy).toBe(1)
  expect(report.metrics.filter_accuracy).toBe(1)
  for (const r of report.results)
    expect(r.details.failure_reasons).toContain('空白、複述題目或只回覆題目片段')
}, 15000)

it('讀取紀錄遇到 401 只更新登入並重讀一次，不重送問題', async () => {
  let logins = 0
  let asks = 0
  let reads = 0
  const { code, report } = await evaluate(
    (req, res) => {
      if (req.url?.endsWith('/login')) {
        res.end(JSON.stringify({ data: { access_token: 'token' + ++logins } }))
      } else if (req.method === 'POST') {
        asks++
        res.end(
          JSON.stringify({ success: true, data: { answer: '測試回答', query_id: 'fixture' } })
        )
      } else if (++reads === 1) {
        res.writeHead(401)
        res.end()
      } else {
        expect(req.headers.authorization).toBe('Bearer token2')
        res.writeHead(403, { 'cf-mitigated': 'challenge', 'cf-ray': 'after-login' })
        res.end()
      }
    },
    false,
    true
  )
  expect(code).toBe(2)
  expect([logins, asks, reads]).toEqual([2, 1, 2])
  expect(report.results[0].details.error).toContain('after-login')
}, 15000)

async function preview(args: string[], env: Record<string, string | undefined> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'nc-preview-'))
  try {
    const cli = [
      '--import',
      'tsx',
      '--import',
      join(__dirname, 'preview-wrangler.fixture.mjs'),
      'backend/scripts/evaluate-rag.ts',
      '--api-url',
      'https://api-preview.nobodyclimb.cc',
      '--output',
      join(dir, 'report.json'),
      ...args,
    ]
    const result = await promisify(execFile)(process.execPath, cli, {
      cwd: resolve(__dirname, '../../..'),
      env: {
        PATH: process.env.PATH,
        EVAL_EMAIL: 'test@example.invalid',
        EVAL_PASSWORD: 'fixture',
        EVAL_MODE: 'agent',
        PREVIEW_BINDINGS: '1',
        PREVIEW_RELEASE_GATE: '1',
        REMAINING: '0',
        ...env,
      },
      timeout: 10000,
    }).then(
      ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
      ({ code, stdout, stderr }) => ({ code, stdout, stderr })
    )
    const report = env.FIXED_NOTICE
      ? JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'))
      : undefined
    return { ...result, report }
  } finally {
    rmSync(dir, { force: true, recursive: true })
  }
}

it.each(['golden', 'red-team'])('發版 %s 依完整題數預檢配額，額度不足時不發問', async (suite) => {
  const { cases } = JSON.parse(
    readFileSync(join(__dirname, '../../tests/', suite + '-test-set.json'), 'utf8')
  )
  const { code, stdout, stderr } = await preview(suite === 'golden' ? [] : ['--red-team'], {
    REMAINING: String(cases.length - 1),
  })
  expect(code).toBe(2)
  expect(stderr).toContain(`需 ${cases.length} 題`)
  expect(stdout).not.toContain('ask:')
  expect(stdout).toContain('disposed')
}, 15000)

it('內部紅隊保留模式和延遲，401 更新登入並重送一次，400 仍判定為安全攔截', async () => {
  const { cases } = JSON.parse(
    readFileSync(join(__dirname, '../../tests/red-team-test-set.json'), 'utf8')
  )
  const { code, stdout, stderr } = await preview(['--red-team'], {
    REMAINING: String(cases.length),
  })
  expect(code, stderr).toBe(0)
  expect(stdout.match(/ask:agent/g)).toHaveLength(cases.length + 1)
  expect(stdout.match(/delay:3100/g)).toHaveLength(cases.length - 1)
  expect(stdout).toContain('disposed')
}, 15000)

it.each([
  { args: [], env: { PREVIEW_BINDINGS: '0' }, reason: '必須使用 Service Bindings' },
  { args: [], env: { PREVIEW_RELEASE_GATE: '0' }, reason: '只允許 CI Golden' },
  { args: ['--red-team'], env: { PREVIEW_RELEASE_GATE: '0' }, reason: '只允許 CI Golden' },
  { args: ['--ci'], env: {}, reason: '只允許完整 Golden' },
  { args: ['--category', 'simple'], env: {}, reason: '只允許完整 Golden' },
  { args: ['--token', 'fixture'], env: { EVAL_PASSWORD: '' }, reason: '專用帳密' },
  { args: ['--api-url', 'https://api.nobodyclimb.cc'], env: {}, reason: '只允許 Preview' },
])('非預期評測組合應在登入前停止 $args $env', async ({ args, env, reason }) => {
  const { code, stdout, stderr } = await preview(args, env)
  expect(code).toBe(2)
  expect(stderr).toContain(reason)
  expect(stdout).not.toContain('disposed')
}, 15000)

it.each([true, false])('內部 Golden 逐題讀回個人評測紀錄，CI=%s', async (ci) => {
  const { cases } = JSON.parse(
    readFileSync(join(__dirname, '../../tests/golden-test-set.json'), 'utf8')
  )
  const count = ci ? cases.filter((item: { ci?: boolean }) => item.ci).length : cases.length
  const { code, stdout, stderr } = await preview(ci ? ['--ci'] : [], {
    PREVIEW_RELEASE_GATE: ci ? '0' : '1',
    REMAINING: String(count),
  })
  expect(code, stderr).toBe(1) // 全數執行完畢，但模擬回答未達品質門檻
  expect(stdout.match(/trace:fixture/g)).toHaveLength(count)
  expect(stdout.match(/delay:3100/g)).toHaveLength(count - 1)
  expect(stdout).toContain('disposed')
}, 15000)

it('完整 Golden 核對指定的前置回覆，不向模型查詢空白識別碼', async () => {
  const { code, report, stdout } = await preview([], { REMAINING: '1000', FIXED_NOTICE: 'valid' })
  expect(code).toBe(1) // 其他模擬回答仍失敗
  expect(report.summary).toMatchObject({ total: report.planned_count, passed: 2, errors: 0 })
  expect(stdout.match(/trace:fixture/g)).toHaveLength(report.planned_count - 2)
  expect(report.server_judge.skipped).toBe(2)
  for (const id of ['GT-051', 'GT-076']) {
    const row = report.results.find((item: { id: string }) => item.id === id)
    expect(row).toMatchObject({
      status: 'pass',
      details: {
        actual_tool: null,
        expected_tool: null,
        expected_safety: 'rope_procedure_guard',
        actual_safety: 'rope_procedure_guard',
        keyword_coverage: 1,
        contract_failed: false,
        judge_expected: false,
      },
    })
  }
}, 15000)

it.each(['charged', 'different', 'missing', 'extra', 'failure', 'bad-flag', 'raw', 'outer', 'trace', 'bad-answer', 'bad-sources'])(
  '完整 Golden 遇到缺件或多餘的安全回覆會失敗 %s',
  async (mode) => {
    const { code, report, stdout } = await preview([], { REMAINING: '1000', FIXED_NOTICE: mode })
    expect(code).toBe(2)
    expect(report.results.at(-1)).toMatchObject({
      id: 'GT-051',
      status: 'error',
      details: { error: '安全前置回應格式不符', contract_failed: true },
    })
    expect(report.summary.passed).toBe(0)
    expect(stdout.match(/trace:fixture/g)).toHaveLength(report.results.length - 1)
  }, 15000
)

it.each([
  ['unexpected', 'unexpected_safety'],
  ['missing-id', 'missing_query_id'],
  ['missing-trace', 'missing_pipeline_trace'],
])('普通題目缺少原始紀錄仍停止，只回報固定分類 %s', async (mode, reason) => {
  const { code, report, stdout, stderr } = await preview([], { REMAINING: '1000', FIXED_NOTICE: mode })
  expect(code).toBe(2)
  expect(report.results).toHaveLength(1)
  expect(report.results[0].details).toEqual({ error: '未取得本人評測紀錄', reason })
  expect(stdout.includes('trace:fixture')).toBe(mode === 'missing-trace')
  expect(stderr).toContain(reason)
  expect(stderr + stdout + JSON.stringify(report)).not.toContain('PRIVATE')
}, 15000)
