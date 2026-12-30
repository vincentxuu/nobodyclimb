// 只驗證靜態圖片的容器和必要標記，不解碼像素。保留格式所需的區段，
// 不複製 EXIF、GPS、XMP、縮圖或註解。照片方向需由客戶端在編碼前轉正。
export function sanitizeAscentImage(
  bytes: Uint8Array
): { bytes: Uint8Array; contentType: string } | null {
  if (bytes.length < 12) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint16(0) === 0xffd8) return jpeg(bytes, view)
  if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) return png(bytes, view)
  if (nameAt(bytes, 0) === 'RIFF' && nameAt(bytes, 8) === 'WEBP') return webp(bytes, view)
  return null
}

function nameAt(b: Uint8Array, i: number) {
  return String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3])
}

function jpeg(b: Uint8Array, v: DataView) {
  const out = new Uint8Array(b.length)
  out.set([0xff, 0xd8])
  let pos = 2
  let used = 2
  let components = 0
  let hasScan = false
  let quant = false
  let huffman = false
  while (pos < b.length) {
    if (b[pos++] !== 0xff) return null
    while (b[pos] === 0xff) pos++
    const marker = b[pos++]
    if (marker === 0xd9) {
      if (!hasScan || pos !== b.length) return null
      out.set([0xff, 0xd9], used)
      return { bytes: out.slice(0, used + 2), contentType: 'image/jpeg' }
    }
    if (pos + 2 > b.length) return null
    const size = v.getUint16(pos)
    const end = pos + size
    if (size < 2 || end > b.length) return null
    if (marker === 0xfe || (marker >= 0xe0 && marker <= 0xef)) {
      pos = end
      continue
    }
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (
        components ||
        size < 11 ||
        b[pos + 2] !== 8 ||
        !v.getUint16(pos + 3) ||
        !v.getUint16(pos + 5)
      )
        return null
      components = b[pos + 7]
      if (!components || components > 4 || size !== 8 + 3 * components) return null
    } else if (marker === 0xdb || marker === 0xc4) {
      if (size === 2) return null
      for (let i = pos + 2; i < end; ) {
        const kind = b[i++]
        if ((kind & 15) > 3 || kind >> 4 > 1) return null
        if (marker === 0xdb) {
          quant = true
          i += kind >> 4 ? 128 : 64
        } else {
          if (i + 16 > end) return null
          let symbols = 0
          for (let k = 0; k < 16; k++) symbols += b[i++]
          if (!symbols || symbols > 256) return null
          huffman = true
          i += symbols
        }
        if (i > end) return null
      }
    } else if (marker === 0xda) {
      const count = b[pos + 2]
      if (
        !components ||
        !quant ||
        !huffman ||
        !count ||
        count > components ||
        size !== 6 + 2 * count
      )
        return null
      hasScan = true
    } else if (marker !== 0xdd || size !== 4) return null
    out.set(b.subarray(pos - 2, end), used)
    used += size + 2
    pos = end
    if (marker !== 0xda) continue
    // 漸進式 JPEG 在各次掃描之間仍可含 APP 區段，不能直接保留後面全部位元組。
    while (pos < b.length) {
      if (b[pos] !== 0xff) {
        pos++
        continue
      }
      const next = b[pos + 1]
      if (next === 0 || (next >= 0xd0 && next <= 0xd7)) {
        pos += 2
        continue
      }
      break
    }
    if (pos === end) return null
    out.set(b.subarray(end, pos), used)
    used += pos - end
  }
  return null
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
  return n
})

function png(b: Uint8Array, v: DataView) {
  const out = new Uint8Array(b.length)
  out.set(b.subarray(0, 8))
  let used = 8
  let color = -1
  let palette = 0
  let transparent = false
  let compressed = 0
  let closed = false
  for (let i = 8; i + 12 <= b.length; ) {
    const size = v.getUint32(i)
    const name = nameAt(b, i + 4)
    const start = i + 8
    const end = start + size
    if (end + 4 > b.length || !/^[a-zA-Z]{2}[A-Z][a-zA-Z]$/.test(name)) return null
    let crc = 0xffffffff
    for (let p = i + 4; p < end; p++) crc = (crc >>> 8) ^ crcTable[(crc ^ b[p]) & 255]
    if (~crc >>> 0 !== v.getUint32(end)) return null
    if (i === 8 && name !== 'IHDR') return null
    if (compressed && name !== 'IDAT') closed = true
    if (name === 'IHDR') {
      if (i !== 8 || size !== 13 || !v.getUint32(start) || !v.getUint32(start + 4)) return null
      const depth = b[start + 8]
      color = b[start + 9]
      if (![0, 2, 3, 4, 6].includes(color) || ![1, 2, 4, 8, 16].includes(depth)) return null
      if ((depth < 8 && color !== 0 && color !== 3) || (depth === 16 && color === 3)) return null
      if (b[start + 10] || b[start + 11] || b[start + 12] > 1) return null
    } else if (name === 'PLTE') {
      if (
        palette ||
        compressed ||
        transparent ||
        !size ||
        size > 768 ||
        size % 3 ||
        color === 0 ||
        color === 4
      )
        return null
      palette = size / 3
    } else if (name === 'tRNS') {
      if (transparent || compressed || !size) return null
      if (color === 3 ? size > palette : color === 0 ? size !== 2 : color !== 2 || size !== 6)
        return null
      transparent = true
    } else if (name === 'IDAT') {
      if (closed || (color === 3 && !palette)) return null
      compressed += size
    } else if (name === 'IEND') {
      if (size || compressed < 8 || end + 4 !== b.length) return null
    } else {
      // 不接受未知必要區段或動畫。其餘附加資訊一律移除。
      if (name[0] === name[0].toUpperCase() || ['acTL', 'fcTL', 'fdAT'].includes(name)) return null
      i = end + 4
      continue
    }
    out.set(b.subarray(i, end + 4), used)
    used += size + 12
    if (name === 'IEND') return { bytes: out.slice(0, used), contentType: 'image/png' }
    i = end + 4
  }
  return null
}

function webp(b: Uint8Array, v: DataView) {
  if (v.getUint32(4, true) !== b.length - 8) return null
  const out = new Uint8Array(b.length)
  out.set(b.subarray(0, 12))
  let used = 12
  let width = 0
  let height = 0
  let alpha = false
  let image = false
  for (let i = 12; i < b.length; ) {
    if (i + 8 > b.length) return null
    const name = nameAt(b, i)
    const size = v.getUint32(i + 4, true)
    const start = i + 8
    const end = start + size + (size & 1)
    if (!size || end > b.length || (size & 1 && b[end - 1])) return null
    if (name === 'VP8X') {
      if (
        i !== 12 ||
        size !== 10 ||
        b[start] & 0xc3 ||
        b[start + 1] ||
        b[start + 2] ||
        b[start + 3]
      )
        return null
      width = (v.getUint32(start + 4, true) & 0xffffff) + 1
      height = (v.getUint32(start + 6, true) >>> 8) + 1
    } else if (name === 'ALPH') {
      if (!width || alpha || image || size < 2) return null
      alpha = true
    } else if (name === 'VP8 ' || name === 'VP8L') {
      if (image) return null
      let w: number
      let h: number
      if (name === 'VP8 ') {
        if (size <= 10 || b[start] & 1 || (v.getUint32(start + 2) & 0xffffff) !== 0x9d012a)
          return null
        w = v.getUint16(start + 6, true) & 0x3fff
        h = v.getUint16(start + 8, true) & 0x3fff
      } else {
        if (alpha || size <= 5 || b[start] !== 0x2f) return null
        const bits = v.getUint32(start + 1, true)
        if (bits >>> 29) return null
        w = (bits & 0x3fff) + 1
        h = ((bits >>> 14) & 0x3fff) + 1
        alpha = Boolean(bits & 0x10000000)
      }
      if (!w || !h || (width && (w !== width || h !== height))) return null
      image = true
    } else if (name === 'EXIF' || name === 'XMP ' || name === 'ICCP') {
      i = end
      continue
    } else return null
    out.set(b.subarray(i, end), used)
    used += end - i
    i = end
  }
  if (!image) return null
  // 重算 RIFF 大小與 VP8X 旗標。保留透明度，不留下指向中繼資料的旗標。
  new DataView(out.buffer).setUint32(4, used - 8, true)
  if (width) out[20] = alpha ? 0x10 : 0
  return { bytes: out.slice(0, used), contentType: 'image/webp' }
}
