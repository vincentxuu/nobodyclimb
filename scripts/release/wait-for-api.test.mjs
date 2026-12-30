import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { apiChanged, apiPaths, checkDeployment } from './wait-for-api.mjs'

const workflow = (path) =>
  readFileSync(new URL('../../.github/workflows/' + path, import.meta.url), 'utf8')

test('只有 push 能部署 Web，必須先檢查同一批變更的 API 發布結果', () => {
  const [pr, deploy] = workflow('deploy.yml').split('\n  deploy:\n')
  assert.match(pr.split('  pull_request:')[0], /'scripts\/release\/wait-for-api\.mjs'/)
  assert.doesNotMatch(pr.split('  pull_request:')[1], /wrangler deploy|wait-for-api/)
  assert.match(deploy, /if: github.event_name == 'push'/)
  const wait = deploy.indexOf('node scripts/release/wait-for-api.mjs')
  assert.ok(wait > 0 && wait < deploy.indexOf('pnpm wrangler deploy'))
  assert.match(deploy, /BEFORE: \$\{\{ github.event.before \}\}/)
  assert.match(deploy, /actions: read/)
  assert.match(deploy, /group: deploy-web-\$\{\{ github.ref \}\}/)
})

const sha = 'a'.repeat(40)
const before = 'b'.repeat(40)
const repository = { full_name: 'org/repo' }
const push = { repo: repository.full_name, branch: 'develop', sha, webId: 10, webNumber: 8 }
const api = {
  id: 7,
  run_number: 3,
  run_attempt: 2,
  event: 'push',
  head_branch: push.branch,
  head_sha: sha,
  repository,
  path: '.github/workflows/deploy-api.yml',
  status: 'in_progress',
}
const web = {
  ...api,
  id: push.webId,
  run_number: push.webNumber,
  path: '.github/workflows/deploy.yml',
}
const success = { status: 'completed', conclusion: 'success' }
const publish = { name: 'Deploy to Cloudflare Workers', ...success }
const job = {
  run_id: api.id,
  head_sha: sha,
  name: 'Deploy to Cloudflare',
  steps: [publish],
  ...success,
}

// 模擬 REST 回傳，不使用 GITHUB_TOKEN 或網路。
function replay({
  runs = [api],
  jobs = [job],
  webId = push.webId,
  webRuns,
  needsApi = true,
  branch = 'develop',
} = {}) {
  const calls = []
  const get = (path) => {
    calls.push(path)
    const base = 'repos/org/repo/actions'
    if (path.startsWith(`${base}/workflows/deploy.yml/runs?`)) {
      const query = path.split('?')[1]
      assert.match(query, /^per_page=20(?:&page=[23])?$/)
      const page = Number(new URLSearchParams(query).get('page') ?? 1)
      const rows = typeof webRuns === 'function' ? webRuns(page) : webRuns
      return { workflow_runs: rows ?? [{ ...web, id: webId, head_branch: branch }] }
    }
    if (path === `${base}/workflows/deploy-api.yml/runs?head_sha=${sha}`)
      return { workflow_runs: typeof runs === 'function' ? runs() : runs }
    if (path === `${base}/runs/7/attempts/2/jobs`)
      return { jobs: typeof jobs === 'function' ? jobs() : jobs }
    assert.fail(path)
  }
  const check = () =>
    checkDeployment({ ...push, branch, needsApi }, { get, pause: async () => {}, attempts: 4 })
  return { calls, check }
}

test('觸發路徑與 API push 一致，比對整批提交，包括刪除與改名', () => {
  const release = workflow('deploy-api.yml')
  assert.ok(release.includes(`    name: ${job.name}\n`))
  assert.ok(release.includes(`      - name: ${publish.name}\n`))
  const [triggers] = release.split('\n  pull_request:')
  assert.deepEqual(
    apiPaths,
    Array.from(triggers.matchAll(/^      - '([^']+)'/gm), (m) => m[1])
  )
  for (const status of [0, 1]) {
    assert.equal(
      apiChanged(before, sha, (command, args) => {
        assert.equal(command, 'git')
        assert.ok(args.includes('--no-renames'))
        assert.deepEqual(args.slice(-apiPaths.length - 3), [before, sha, '--', ...apiPaths])
        return { status }
      }),
      status === 1
    )
  }
  assert.throws(() => apiChanged(before, sha, () => ({ status: 128 })), /diff/)
  assert.throws(() => apiChanged('0'.repeat(40), sha), /before/)
})

test('純 Web 僅檢查過期的 Web 發布，不等待或重跑 API', async () => {
  const { calls, check } = replay({ needsApi: false })
  await check()
  assert.equal(calls.length, 1)
  assert.match(calls[0], /workflows\/deploy.yml/)
  await assert.rejects(replay({ webId: 11, needsApi: false }).check(), /Web/)
})

test('先排除其他分支、工作流、儲存庫和非 push 事件，再依工作流序號判斷最新發布', async () => {
  const other = [
    { head_branch: 'main' },
    { path: '.github/workflows/other.yml' },
    { repository: { full_name: 'another/repo' } },
    { event: 'pull_request' },
    { event: 'workflow_dispatch' },
  ].map((patch) => ({ ...web, id: 11, run_number: 9, ...patch }))
  const older = { ...web, id: 9, run_number: 7, head_sha: before, run_attempt: 5 }
  await replay({ webRuns: [...other, older, web] }).check()
  await replay({ webRuns: (page) => (page === 1 ? Array(20).fill(other[0]) : [web]) }).check()
  await assert.rejects(replay({ webRuns: [{ ...web, head_sha: before }] }).check(), /Web/)
  await assert.rejects(replay({ webRuns: [{ ...web, run_number: null }] }).check(), /Web/)
})

test('清單暫空或只顯示較早版本時重查，未確認目前發布前不查 API 或放行', async () => {
  const stale = { ...web, run_number: 7, head_sha: before, id: 9 }
  const replies = [[], [stale], [web]]
  const ok = replay({ webRuns: () => replies.shift() })
  await ok.check()
  assert.equal(replies.length, 0)
  assert.equal(ok.calls.filter((path) => path.includes('deploy-api.yml')).length, 1)
  for (const webRuns of [[], [stale], Array(20).fill({ ...web, head_branch: 'main' })]) {
    const blocked = replay({ webRuns })
    await assert.rejects(blocked.check(), /Web/)
    assert.ok(blocked.calls.length > 1 && blocked.calls.length <= 9)
    assert.ok(blocked.calls.every((path) => path.includes('/deploy.yml/')))
  }
})

test('等待 API 時若出現更新的同分支 push，連相同 SHA 的舊次執行也不得部署', async () => {
  const replies = [[web], [web, { ...web, id: 11, run_number: 9 }]]
  const blocked = replay({ webRuns: () => replies.shift(), runs: [] })
  await assert.rejects(blocked.check(), /不是最新的 Web/)
  assert.equal(blocked.calls.filter((path) => path.includes('deploy-api.yml')).length, 1)
})

test('先等候尚未出現的 run 及工作，再接受成功部署，不等待 Preview Golden', async () => {
  const runs = [[], [{ ...api, status: 'pending' }], [api], [api]]
  const jobs = [[{ ...job, status: 'in_progress', conclusion: null }], [job]]
  await replay({ runs: () => runs.shift(), jobs: () => jobs.shift() }).check()
  assert.equal(jobs.length, 0)
  await replay({
    runs: [{ ...api, status: 'completed', conclusion: 'failure' }],
    jobs: [job, { name: 'Preview Golden via Service Bindings', conclusion: 'failure' }],
  }).check()
  await replay({ branch: 'main', runs: [{ ...api, head_branch: 'main', ...success }] }).check()
  await assert.rejects(replay({ webId: 11 }).check(), /Web/)
  assert.equal(runs.length, 0)
})

test('沒有相符部署時有界等待，拒絕其他專案、分支、版本、工作流及手動預檢', async () => {
  const runs = [
    { repository: { full_name: 'fork/repo' } },
    { head_branch: 'main' },
    { head_sha: before },
    { path: '.github/workflows/other.yml' },
    { event: 'workflow_dispatch' },
  ].map((patch) => ({ ...api, ...patch }))
  const { calls, check } = replay({ runs })
  await assert.rejects(check(), /逾時/)
  assert.equal(calls.filter((p) => p.includes('deploy-api.yml')).length, 4)
  assert.ok(!calls.some((p) => p.endsWith('/jobs')))
})

test('拒絕失敗、取消、略過、未知或缺漏的發布工作及部署步驟', async () => {
  const runs = [{ ...api, ...success }]
  for (const conclusion of ['failure', 'cancelled', 'skipped', 'timed_out', null]) {
    await assert.rejects(replay({ runs, jobs: [{ ...job, conclusion }] }).check(), /部署/)
    await assert.rejects(
      replay({ runs, jobs: [{ ...job, steps: [{ ...publish, conclusion }] }] }).check(),
      /部署/
    )
  }
  for (const jobs of [
    [],
    [{ ...job, steps: [] }],
    [{ ...job, head_sha: before }],
    [{ ...job, run_id: 1 }],
    [{ ...job, name: 'preflight' }],
  ]) {
    await assert.rejects(replay({ runs, jobs }).check(), /部署/)
  }
  await assert.rejects(
    replay({
      runs: () => {
        throw new Error('503')
      },
    }).check(),
    /503/
  )
})

test('重推同一 SHA，只能看最新一次 push，不能沿用舊的成功結果', async () => {
  const older = { ...api, id: 4, run_number: 2, ...success }
  const newer = { ...api, status: 'completed', conclusion: 'failure' }
  const { check } = replay({ runs: [older, newer], jobs: [{ ...job, conclusion: 'failure' }] })
  await assert.rejects(check(), /部署未成功/)
})
