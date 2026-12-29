import type { AILogDetail } from '@/lib/api/admin-ai'

const modeLabels = {
  body: '正文',
  summary: '摘要',
  omitted: '略過',
  builtin: '內建提示',
}
const bodyReasons = {
  missing: '找不到正文',
  unavailable: '正文讀取失敗',
  body_limit: '正文超過單份上限',
  section_limit: '正文超過技能區剩餘額度',
}
const omissionReasons = {
  summary_limit: '摘要超過單份上限',
  section_limit: '摘要超過技能區剩餘額度',
}

export function SkillContextCard({
  pipelineTrace,
}: {
  pipelineTrace: AILogDetail['pipeline_trace']
}) {
  const context = pipelineTrace?.skill_context
  if (!context?.entries?.length) return null

  return (
    <section className="rounded-xl border border-wb-20 bg-white p-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-wb-100">技能載入</h2>
        <span className="text-xs text-wb-70">約 {context.estimated_tokens} tokens</span>
      </div>
      <ul className="divide-y divide-wb-10">
        {context.entries.map(({ index, mode, reason, omission }) => (
          <li key={index} className="flex flex-wrap items-center gap-2 py-2 text-sm">
            <span className="break-all font-mono text-wb-100">
              {pipelineTrace?.routing?.skills?.[index] || `技能 ${index + 1}`}
            </span>
            <span className="rounded-md bg-wb-10 px-2 py-0.5 text-xs font-medium text-wb-90">
              {modeLabels[mode]}
            </span>
            {(reason || omission) && (
              <span className="text-xs text-wb-70">
                {[reason && bodyReasons[reason], omission && omissionReasons[omission]]
                  .filter(Boolean)
                  .join('，')}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
