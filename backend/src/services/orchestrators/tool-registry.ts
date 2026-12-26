// RAG 工具註冊機制：統一管理工具 metadata，支援動態 prompt 生成

export interface ToolParameter {
  name: string
  description: string
  required: boolean
  enum?: string[]
}

export interface RAGToolDefinition {
  name: string
  displayName: string
  description: string
  /**
   * 選工具的判準（改良版，2026-12 Clef 離線評測用的 criteria）。
   * LLM prompt 與 Clef router 都會用到：放在 description 前面，原 description 當補充說明。
   */
  selectionCriteria?: string
  triggerSignals: string[]
  parameters: ToolParameter[]
  queryType: string
  llmModel: 'main' | 'lightweight'
}

class ToolRegistry {
  private tools = new Map<string, RAGToolDefinition>()

  register(tool: RAGToolDefinition): void {
    this.tools.set(tool.name, tool)
  }

  get(name: string): RAGToolDefinition | undefined {
    return this.tools.get(name)
  }

  getAll(): RAGToolDefinition[] {
    return [...this.tools.values()]
  }

  getValidToolNames(): string[] {
    return [...this.tools.keys()]
  }

  /**
   * 動態生成 TOOL_SELECTION_PROMPT 的工具描述區塊。
   * 僅生成工具列表描述，不含規則邏輯和模板變數（{crags} 等）。
   */
  generatePromptBlock(): string {
    const tools = this.getAll()
    return tools
      .map((t) => {
        const params = t.parameters.map((p) => {
          const enumStr = p.enum ? `（只能填 ${p.enum.join('/')}）` : ''
          return `${p.name}${enumStr}`
        })
        const paramsStr = params.length > 0 ? `\n  可用參數：${params.join(', ')}` : ''
        const signalsStr =
          t.triggerSignals.length > 0 ? `\n  信號詞：「${t.triggerSignals.join('」「')}」` : ''
        return `- ${t.name}：${describeTool(t)}${paramsStr}${signalsStr}`
      })
      .join('\n')
  }

  /**
   * Clef router 的 choice criteria：{工具名: 判準}。
   * 格式與離線評測（improved criteria）一致：`判準。（工具說明：description；信號詞：「…」）`
   */
  clefCriteria(): Record<string, string> {
    const criteria: Record<string, string> = {}
    for (const t of this.getAll()) {
      const base =
        t.description +
        (t.triggerSignals.length ? `；信號詞：「${t.triggerSignals.join('」「')}」` : '')
      criteria[t.name] = t.selectionCriteria
        ? `${t.selectionCriteria}。（工具說明：${base}）`
        : base
    }
    return criteria
  }
}

function describeTool(t: RAGToolDefinition): string {
  return t.selectionCriteria ? `${t.selectionCriteria}。（${t.description}）` : t.description
}

// 建立全域 registry 並註冊現有 5 個工具
const registry = new ToolRegistry()

registry.register({
  name: 'search_routes',
  displayName: '路線語義搜尋',
  description: '搜尋攀岩路線（語義搜尋，適合開放性問題）',
  selectionCriteria:
    '描述性或語意性的路線問題（「適合初學者的路線」「風景好」「有趣」「某條路線怎麼爬」），或指定了岩場「區域」（如校門口、鐘塔）的路線清單；不需要精確數字或完整清單',
  triggerSignals: [],
  parameters: [
    { name: 'crag_name', description: '岩場名稱', required: false },
    { name: 'area_name', description: '岩場區域名稱', required: false },
    { name: 'grade', description: '難度，如 "5.11b" 或 "5.10-5.12"', required: false },
    {
      name: 'route_type',
      description: '路線類型',
      required: false,
      enum: ['sport', 'trad', 'boulder', 'mixed'],
    },
    { name: 'region', description: '地區', required: false },
  ],
  queryType: 'simple',
  llmModel: 'main',
})

registry.register({
  name: 'search_crags',
  displayName: '岩場資訊搜尋',
  description: '搜尋岩場資訊（包含岩場特性、交通、注意事項等）',
  selectionCriteria:
    '岩場本身的資訊：特色、交通、怎麼去、岩質、季節、注意事項、適不適合新手、在哪裡、岩場分成哪些區域',
  triggerSignals: [],
  parameters: [
    { name: 'crag_name', description: '岩場名稱', required: false },
    { name: 'region', description: '地區', required: false },
    { name: 'climbing_type', description: '攀登類型', required: false },
  ],
  queryType: 'simple',
  llmModel: 'main',
})

registry.register({
  name: 'general_knowledge',
  displayName: '一般攀岩知識',
  description: '只用於回答與特定岩場無關的一般攀岩知識（如裝備選購、基礎技術、訓練方法）',
  selectionCriteria:
    '與任何特定岩場或地點無關的一般攀岩知識：術語（redpoint、onsight）、裝備、技術、訓練、安全',
  triggerSignals: [],
  parameters: [],
  queryType: 'general-knowledge',
  llmModel: 'lightweight',
})

registry.register({
  name: 'search_sql',
  displayName: 'SQL 精確查詢',
  description:
    '精確計數/統計/篩選/資料查詢（如「有幾條」「列出」「幾顆bolt」「FA是誰」「最多」「各難度」「我完攀了幾條」「我有幾條rp」）',
  selectionCriteria:
    '要精確數字、清單、排名或極值的問題都選這個：「有幾條」「幾條」「多少條」「統計」「數量」「列出」「有哪些…路線」（岩場內依難度/類型列路線，如「龍洞有哪些 5.10 的路線」「墾丁 5.11 到 5.12 的路線有哪些」「有哪些 sport 路線」）「最難」「最高」「最簡單」「最長」「幾級」「難度是多少」「幾顆bolt」「FA是誰」「首攀」「哪個岩場最多」「各難度分佈」「路線類型分佈（運攀/傳攀各幾條）」「有哪些影片」，以及使用者自己的紀錄（「我爬過」「我完攀」「我最高」「我有幾條」）',
  triggerSignals: [
    '有幾條',
    '幾條路線',
    '有哪些路線',
    '路線有哪些',
    '列出',
    '幾顆bolt',
    'FA是誰',
    '首攀',
    '哪個岩場最多',
    '各難度分佈',
    '有哪些影片',
    '我完攀了',
    '我有幾條rp',
    '我爬過',
    '我最高',
    '我評了幾星',
  ],
  parameters: [
    { name: 'crag_name', description: '岩場名稱', required: false },
    { name: 'grade', description: '難度', required: false },
    {
      name: 'route_type',
      description: '路線類型',
      required: false,
      enum: ['sport', 'trad', 'boulder', 'mixed'],
    },
    { name: 'route_name', description: '路線名稱', required: false },
    { name: 'region', description: '地區', required: false },
  ],
  queryType: 'sql',
  llmModel: 'lightweight',
})

registry.register({
  name: 'hybrid',
  displayName: '混合推薦查詢',
  description:
    '推薦型查詢，需要 SQL 候選集 + LLM 推薦（如「推薦我幾條龍洞的初級路線」「推薦適合入門的路線」，且有指定岩場或具體條件）',
  selectionCriteria:
    '「推薦」「建議」「適合我」且帶有具體岩場或難度等條件的推薦型問題（先用 SQL 篩選候選，再由 LLM 推薦）',
  triggerSignals: ['推薦', '建議'],
  parameters: [
    { name: 'crag_name', description: '岩場名稱', required: false },
    { name: 'grade', description: '難度', required: false },
    {
      name: 'route_type',
      description: '路線類型',
      required: false,
      enum: ['sport', 'trad', 'boulder', 'mixed'],
    },
    { name: 'region', description: '地區', required: false },
  ],
  queryType: 'hybrid',
  llmModel: 'main',
})

registry.register({
  name: 'multi_tool',
  displayName: '多工具組合查詢',
  description:
    '同時涉及兩種以上不同需求的複合查詢（如同時需要統計數據和語義推薦、同時查詢路線資訊和岩場資訊），與 hybrid 的區別：hybrid 是「SQL篩選+LLM推薦」固定組合，multi_tool 是任意工具的自由組合',
  selectionCriteria:
    '同一句話裡有兩種以上不同需求、需要組合不同工具（例如同時要統計數字又要推薦，或同時問路線與岩場交通）',
  triggerSignals: ['同時', '另外也', '順便', '以及', '還有...也'],
  parameters: [],
  queryType: 'multi-tool',
  llmModel: 'main',
})

export { ToolRegistry }
export default registry
