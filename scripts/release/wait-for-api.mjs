// Web 發布前檢查同一個 push 的 API。只看實際部署工作，不等待後續的 Preview Golden。
import { execFileSync, spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

// 測試會核對 deploy-api.yml 的 push.paths。
export const apiPaths = [
  'backend/**',
  'packages/**',
  'scripts/blog/**',
  'pnpm-lock.yaml',
  'scripts/release/verify_ascent_photos.py',
  '.github/workflows/deploy-api.yml',
]

export function apiChanged(before, sha, git = spawnSync) {
  if (!/^[a-f0-9]{40}$/.test(before) || /^0+$/.test(before)) throw new Error('缺少有效的 before')
  const { status } = git('git', ['diff', '--quiet', '--no-renames', before, sha, '--', ...apiPaths])
  if (status !== 0 && status !== 1) throw new Error('git diff 失敗，無法判斷 API 是否有變更')
  return status === 1
}

function getJson(path) {
  return JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', timeout: 15_000 }))
}

function deployed(base, { repo, branch, sha }, get) {
  const path = `${base}/workflows/deploy-api.yml/runs?event=push&branch=${branch}&head_sha=${sha}`
  const run = get(path)
    .workflow_runs.toSorted((a, b) => b.run_number - a.run_number)
    .find(
      (item) =>
        item.event === 'push' &&
        item.head_branch === branch &&
        item.head_sha === sha &&
        item.repository?.full_name === repo &&
        item.path === '.github/workflows/deploy-api.yml'
    )
  if (!run || run.status === 'pending' || run.status === 'queued') return false
  // 限本次 attempt，不能用前一次重跑的成功紀錄放行。
  const { jobs } = get(`${base}/runs/${run.id}/attempts/${run.run_attempt}/jobs`)
  const job = jobs.find(
    (item) =>
      item.name === 'Deploy to Cloudflare' && item.run_id === run.id && item.head_sha === sha
  )
  if (job?.status !== 'completed' && run.status !== 'completed') return false
  const step = job?.steps?.find((item) => item.name === 'Deploy to Cloudflare Workers')
  if (
    job?.status !== 'completed' ||
    job.conclusion !== 'success' ||
    step?.status !== 'completed' ||
    step.conclusion !== 'success'
  ) {
    throw new Error(`API 部署未成功，請檢查 run ${run.id} 的 Deploy to Cloudflare 工作`)
  }
  return true
}

export async function checkDeployment(
  push,
  // 每 30 秒查一次。main 預留正式 smoke 的時間，develop 可能排在前一版的評測後。
  { get = getJson, pause = delay, attempts = push.branch === 'main' ? 40 : 110 } = {}
) {
  const { repo, branch, sha, webId, needsApi } = push
  const base = `repos/${repo}/actions`
  for (let i = 0; i < attempts; i++) {
    if (i) await pause(30_000)
    // 只比同分支的 Web push，不因較新的文件提交而略過仍需要的發布。
    const [latest] = get(
      `${base}/workflows/deploy.yml/runs?event=push&branch=${branch}&per_page=1`
    ).workflow_runs
    if (latest?.id !== webId || latest.head_sha !== sha) {
      throw new Error('不是最新的 Web 發布，停止部署')
    }
    if (!needsApi || deployed(base, push, get)) return
    if (!i) process.stdout.write(`等待 ${branch} ${sha} 的 API 部署\n`)
  }
  throw new Error('等待 API 部署逾時')
}

if (import.meta.main) {
  const { GITHUB_REPOSITORY, GITHUB_REF_NAME, GITHUB_SHA, GITHUB_RUN_ID, BEFORE } = process.env
  await checkDeployment({
    repo: GITHUB_REPOSITORY,
    branch: GITHUB_REF_NAME,
    sha: GITHUB_SHA,
    webId: Number(GITHUB_RUN_ID),
    needsApi: apiChanged(BEFORE, GITHUB_SHA),
  })
}
