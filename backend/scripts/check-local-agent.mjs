// 用獨立的本機 D1 驗證指令與實際初始化結果。只清除本次建立的暫存目錄。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'nc-check-agent-'))
const agent = join(root, 'agent')
const schema = join(root, 'schema')
const run = (cmd, ...args) =>
  execFileSync(cmd, args, {
    encoding: 'utf8',
    stdio: 'pipe',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
  })
const init = (dir, ...args) => run('pnpm', 'db:init:agent', '--persist-to', dir, ...args)
function query(dir, sql) {
  return JSON.parse(
    run(
      'wrangler',
      'd1',
      'execute',
      'DB',
      '--local',
      '--persist-to',
      dir,
      '--json',
      '--command',
      sql
    )
  ).map((row) => row.results)
}
try {
  assert.throws(() => init(agent, '--remote'), /Unknown option/)
  init(agent)
  const [config, skills, tools, guards, fk] = query(
    agent,
    `
  SELECT value FROM ai_config WHERE key='ai_mode';
  SELECT slug,allowed_tools FROM skill s JOIN skill_binding b ON b.skill_id=s.id AND b.tenant_id=s.tenant_id
    JOIN skill_version v ON v.skill_id=s.id AND v.id=COALESCE(b.pinned_version_id,s.latest_version_id)
    WHERE b.enabled=1 AND s.tenant_id='default' AND b.subject_type='agent' AND b.subject_id='default' AND v.status='published';
  SELECT name FROM tools WHERE name LIKE '%goal%' AND enabled=1 AND requires_auth=1 ORDER BY name;
  SELECT name FROM hooks WHERE enabled=1 AND blocking=1 AND on_failure='fail_closed' ORDER BY name;
  PRAGMA foreign_key_check;`
  )
  assert.deepEqual(config, [{ value: 'agent' }])
  assert.equal(skills.length, 8)
  for (const [slug, tool] of [
    ['coaching', 'suggest_training'],
    ['recommend', 'recommend'],
  ]) {
    assert.ok(JSON.parse(skills.find((row) => row.slug === slug).allowed_tools).includes(tool))
  }
  assert.deepEqual(tools, [{ name: 'draft_goal_change' }, { name: 'list_goals' }])
  assert.deepEqual(guards, [{ name: 'input_guard' }, { name: 'output_guard' }])
  assert.deepEqual(fk, [])
  query(agent, "UPDATE tools SET enabled=0 WHERE name='draft_goal_change'")
  assert.throws(() => init(agent), /僅限空白本機資料庫/)
  assert.deepEqual(query(agent, "SELECT enabled FROM tools WHERE name='draft_goal_change'"), [
    [{ enabled: 0 }],
  ])
  run('pnpm', 'db:migrate', '--persist-to', schema)
  assert.deepEqual(
    query(schema, "SELECT name FROM tools; SELECT value FROM ai_config WHERE key='ai_mode'"),
    [[], []]
  )
  assert.throws(() => init(schema), /僅限空白本機資料庫/)
  console.log('本機 D1 驗證通過，已核對技能、工具、防護、拒絕遠端參數與既有資料保護')
} finally {
  rmSync(root, { recursive: true, force: true })
}
