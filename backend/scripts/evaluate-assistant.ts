import { readFileSync } from 'node:fs'
import { cards, evaluateAssistant } from './lib/assistant-eval'

// --list 列出規格；傳入 JSON 結果檔則離線評分。不向模型或遠端服務發送資料。
const path = process.argv[2]
if (path === '--list') {
  process.stdout.write(JSON.stringify(cards, null, 2) + '\n')
} else if (path) {
  try {
    const report = evaluateAssistant(JSON.parse(readFileSync(path, 'utf8')))
    process.stdout.write(JSON.stringify(report, null, 2) + '\n')
    if (!report.passed) process.exitCode = 1
  } catch {
    // 解析錯誤可能包含原始輸入、欄位或檔案路徑。
    process.stderr.write('無法讀取評測資料，請檢查檔案、格式、題目和試次。\n')
    process.exitCode = 2
  }
} else {
  process.stderr.write(
    '用法：pnpm exec tsx scripts/evaluate-assistant.ts --list 或 <結果檔.json>\n',
  )
  process.exitCode = 2
}
