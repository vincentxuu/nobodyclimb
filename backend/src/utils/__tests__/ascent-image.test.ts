import { describe, expect, it } from 'vitest'
import { sanitizeAscentImage } from '../ascent-image'

// ImageMagick 產生的 3×2 測試色塊。使用實際編碼的位元組，包含漸進式與透明度。
const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAACAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABgj/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABykX//Z',
  'base64'
)
const progressive = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wgARCAACAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAVAQEBAAAAAAAAAAAAAAAAAAAEB//aAAwDAQACEAMQAAABnopA/wD/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAEFAn//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/AX//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/AX//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAY/An//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/IX//2gAMAwEAAgADAAAAEAv/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/EH//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/EH//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/EH//2Q==',
  'base64'
)
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEElEQVQI12P8zwAFTDAGAwATKQEDO7FpHgAAAABJRU5ErkJggg==',
  'base64'
)
const webp = Buffer.from(
  'UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoDAAIAAgA0JaACdLoB+AADsAD+8MQL/yC5YXXI1/8gP+QH/ID/+PIAAAA=',
  'base64'
)
const alpha = Buffer.from(
  'UklGRlIAAABXRUJQVlA4WAoAAAAQAAAAAgAAAQAAQUxQSAcAAAAAREREREREAFZQOCAkAAAAcAEAnQEqAwACAAIANCWMAnQBQAAA/vlPPBrvSfFjCaSOwAAA',
  'base64'
)
const lossless = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAkAAEAcQERGIiP4HAA==', 'base64')

const metadata = Buffer.from('Exif\0\0GPS:private')
function insert(bytes: Buffer, at: number, ...parts: Buffer[]) {
  return Buffer.concat([bytes.subarray(0, at), ...parts, bytes.subarray(at)])
}
function pngChunk(name: string, payload = metadata) {
  const chunk = Buffer.alloc(payload.length + 12)
  chunk.writeUInt32BE(payload.length)
  chunk.write(name, 4)
  payload.copy(chunk, 8)
  let crc = 0xffffffff
  for (const n of chunk.subarray(4, -4)) {
    crc ^= n
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  chunk.writeUInt32BE(~crc >>> 0, chunk.length - 4)
  return chunk
}
function webpChunk(name: string) {
  const chunk = Buffer.alloc(8 + metadata.length + (metadata.length & 1))
  chunk.write(name)
  chunk.writeUInt32LE(metadata.length, 4)
  metadata.copy(chunk, 8)
  return chunk
}
function clean(bytes: Buffer) {
  const input = Buffer.from(bytes)
  const result = sanitizeAscentImage(input)
  expect(input).toEqual(bytes)
  expect(result).not.toBeNull()
  const body = Buffer.from(result!.bytes)
  expect(body.includes(metadata)).toBe(false)
  expect(sanitizeAscentImage(body)).toEqual(result)
  return body
}
describe('攀登照片的容器與中繼資料', () => {
  it.each([
    ['image/jpeg', jpeg],
    ['image/jpeg', progressive],
    ['image/png', png],
    ['image/webp', webp],
    ['image/webp', alpha],
    ['image/webp', lossless],
  ] as const)('辨識 %s，任意截斷或夾帶尾端內容均拒絕', (mime, bytes) => {
    const input = Buffer.concat([metadata, bytes, metadata]).subarray(
      metadata.length,
      -metadata.length
    )
    expect(sanitizeAscentImage(input)?.contentType).toBe(mime)
    clean(input)
    for (let i = 0; i < input.length; i++)
      expect(sanitizeAscentImage(input.subarray(0, i))).toBeNull()
    expect(sanitizeAscentImage(Buffer.concat([input, metadata]))).toBeNull()
  })
  it('JPEG 的檔頭、掃描之間、最後一個掃描後都不能夾帶位置、註解或縮圖', () => {
    const app = (marker: number) =>
      Buffer.concat([Buffer.from([0xff, marker, 0, metadata.length + 2]), metadata])
    const first = progressive.indexOf(Buffer.from([0xff, 0xda]))
    const next = progressive.indexOf(Buffer.from([0xff, 0xda]), first + 2)
    expect(next).toBeGreaterThan(first)
    const withComment = insert(progressive, progressive.length - 2, app(0xfe))
    const extra = insert(withComment, next, app(0xe1), app(0xed))
    expect(clean(insert(extra, 2, app(0xe0), app(0xe1), app(0xe2)))).toEqual(clean(progressive))
  })
  it('JPEG 不接受不完整區段或缺失掃描', () => {
    for (const part of [
      [0xff, 0xe1, 0, 1],
      [0xff, 0xdb, 0, 3, 0],
      [0xff, 0xc4, 0, 3, 0],
    ]) {
      expect(sanitizeAscentImage(insert(jpeg, 2, Buffer.from(part)))).toBeNull()
    }
    expect(sanitizeAscentImage(Buffer.from([0xff, 0xd8, ...metadata, 0xff, 0xd9]))).toBeNull()
  })
  it('PNG 只保留影像區塊，拒絕錯誤校驗碼、未知必要區塊、動畫', () => {
    expect(clean(insert(png, 33, pngChunk('eXIf'), pngChunk('iTXt'), pngChunk('tEXt')))).toEqual(
      png
    )
    const damaged = Buffer.from(png)
    damaged[45] ^= 1
    for (const image of [
      damaged,
      insert(png, 33, pngChunk('acTL')),
      insert(png, 33, pngChunk('ABCD')),
    ]) {
      expect(sanitizeAscentImage(image)).toBeNull()
    }
  })
  it('WebP 移除 EXIF、色彩設定和 XMP，保留 ALPH，修正長度與旗標', () => {
    const withProfile = insert(alpha, 30, webpChunk('ICCP'))
    const extended = Buffer.concat([withProfile, webpChunk('EXIF'), webpChunk('XMP ')])
    extended.writeUInt32LE(extended.length - 8, 4)
    extended[20] = 0x3c
    expect(clean(extended)).toEqual(alpha)
    extended[20] |= 2
    expect(sanitizeAscentImage(extended)).toBeNull()
  })
  it('WebP 拒絕內層長度異常、重複圖像、無圖像與不一致的尺寸', () => {
    const tooLarge = Buffer.from(webp)
    tooLarge.writeUInt32LE(0xffffffff, 16)
    const wrongSize = Buffer.from(alpha)
    wrongSize[24] = 44
    const twice = Buffer.concat([webp, webp.subarray(12)])
    twice.writeUInt32LE(twice.length - 8, 4)
    const empty = Buffer.concat([webp.subarray(0, 12), webpChunk('EXIF')])
    empty.writeUInt32LE(empty.length - 8, 4)
    for (const invalid of [tooLarge, wrongSize, twice, empty])
      expect(sanitizeAscentImage(invalid)).toBeNull()
  })
  it('拒絕副檔名偽裝和含指令的文件格式', () => {
    expect(sanitizeAscentImage(Buffer.from('<svg onload="alert(1)"/>'))).toBeNull()
  })
})
