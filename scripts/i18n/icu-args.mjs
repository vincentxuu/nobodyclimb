/**
 * 零依賴的 ICU message 參數擷取（供 check-i18n.mjs 比對各語系占位符）。
 *
 * 回傳 { args, tags }：
 *  - args：所有 `{name}`、`{count, plural, ...}` 等參數名（含 plural/select 分支內的）
 *  - tags：next-intl rich text 標籤名（`<b>…</b>` → 'b'）
 * 解析失敗（大括號不平衡）時丟出 Error，讓呼叫端回報為語法錯誤。
 */
const ID = /[\p{L}\p{N}_]/u
const BRANCH_TYPES = new Set(['plural', 'select', 'selectordinal'])

export function extractIcu(message) {
  const args = new Set()
  const tags = new Set()
  let i = 0
  const s = message

  const ws = () => {
    while (i < s.length && /\s/.test(s[i])) i++
  }
  const ident = () => {
    const start = i
    while (i < s.length && ID.test(s[i])) i++
    return s.slice(start, i)
  }

  // 解析一段訊息文字，直到遇到未配對的 '}'（depth>0）或字串結尾
  function parseText(nested) {
    while (i < s.length) {
      const c = s[i]
      if (c === "'" && (s[i + 1] === '{' || s[i + 1] === '}' || s[i + 1] === "'")) {
        // ICU 跳脫：'{' … '  或 ''
        if (s[i + 1] === "'") {
          i += 2
          continue
        }
        const end = s.indexOf("'", i + 1)
        i = end === -1 ? s.length : end + 1
        continue
      }
      if (c === '{') {
        i++
        parseArg()
        continue
      }
      if (c === '}') {
        if (!nested) throw new Error(`多出的 '}'（位置 ${i}）`)
        return
      }
      if (c === '<') {
        const m = /^<\/?([A-Za-z][\w-]*)\s*\/?>/.exec(s.slice(i))
        if (m) {
          tags.add(m[1])
          i += m[0].length
          continue
        }
      }
      i++
    }
    if (nested) throw new Error("缺少對應的 '}'")
  }

  function parseArg() {
    ws()
    const name = ident()
    if (!name) throw new Error(`'{' 後面不是參數名（位置 ${i}）`)
    args.add(name)
    ws()
    if (s[i] === '}') {
      i++
      return
    }
    if (s[i] !== ',') throw new Error(`參數 ${name} 後面格式錯誤（位置 ${i}）`)
    i++
    ws()
    const type = ident()
    ws()
    if (BRANCH_TYPES.has(type)) {
      if (s[i] !== ',') throw new Error(`${type} 參數 ${name} 缺少分支`)
      i++
      // 分支：selector {message} …
      for (;;) {
        ws()
        if (s[i] === '}') {
          i++
          return
        }
        if (i >= s.length) throw new Error(`${type} 參數 ${name} 未結束`)
        while (i < s.length && !/[\s{]/.test(s[i])) i++ // selector，如 one / =0 / offset:1
        ws()
        if (s[i] !== '{') continue // offset:1 之類
        i++
        parseText(true)
        i++ // 吃掉分支結尾 '}'
      }
    }
    // number / date / time 等：略過到對應的 '}'
    let depth = 1
    while (i < s.length && depth > 0) {
      if (s[i] === '{') depth++
      else if (s[i] === '}') depth--
      i++
    }
    if (depth > 0) throw new Error(`參數 ${name} 未結束`)
  }

  parseText(false)
  return { args, tags }
}
