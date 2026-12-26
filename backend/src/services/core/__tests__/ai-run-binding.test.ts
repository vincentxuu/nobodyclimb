import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Workers AI binding 的 run 是依賴 this 的方法：`const run = env.AI.run; run(...)` 會立刻丟
 * TypeError，若外層 try/catch 吞錯就會變成「功能靜默失效」（追問改寫曾因此三個月都回 null）。
 * `(env.AI.run as Function)(...)` 保留 this，可以用；把 run 指派給變數或解構出來則不行。
 */
const SRC_ROOT = join(__dirname, '../../..')
const DETACHED = [
  /=\s*\(?\s*(?:this\.)?env\.AI\.run\b(?!\s*\()(?![^\n]*\)\s*\()/,
  /\{\s*run\s*\}\s*=\s*(?:this\.)?env\.AI\b/,
]

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (name === '__tests__' || name === 'node_modules') continue
      walk(p, out)
    } else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) {
      out.push(p)
    }
  }
  return out
}

describe('env.AI.run 不可脫離 binding 呼叫', () => {
  it('src 內沒有把 env.AI.run 指派給變數或解構', () => {
    const offenders: string[] = []
    for (const file of walk(SRC_ROOT)) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (DETACHED.some((re) => re.test(line))) {
            offenders.push(`${relative(SRC_ROOT, file)}:${i + 1}: ${line.trim()}`)
          }
        })
    }
    expect(offenders).toEqual([])
  })
})
