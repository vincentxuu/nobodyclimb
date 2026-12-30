import { GraphState } from '../state'

// 各圖沿用原本的節點開關，由路由在訊息寫入後統一啟動。
export async function memoryExtractorNode(state: GraphState): Promise<Partial<GraphState>> {
  if (state.waitUntilCtx && state.userId && state.request.query)
    state.env.requestMemoryExtraction?.()
  return {}
}
