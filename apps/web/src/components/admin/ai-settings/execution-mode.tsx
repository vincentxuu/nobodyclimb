// 與 backend/src/services/core/config.ts 一致。只有缺少 ai_mode 才沿用舊版 react。
export function resolveExecutionMode(mode: string | undefined, strategy: string | undefined) {
  return mode === 'agent' || (!mode && strategy === 'react') ? 'agent' : 'pipeline'
}

export function AIConfigError({ onRetry }: { onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-xl border border-wb-20 bg-white p-4 text-sm text-wb-90"
    >
      無法讀取 AI 設定，請重新載入後再操作。
      <button
        type="button"
        onClick={onRetry}
        className="rounded-lg border border-wb-30 px-3 py-2 hover:bg-wb-5"
      >
        重新載入
      </button>
    </div>
  )
}
