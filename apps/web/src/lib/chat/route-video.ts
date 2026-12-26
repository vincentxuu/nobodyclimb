// 只替換系統產生的影片標籤，保留具名影片、一般連結與不同時間點。
export function routeVideoKey(label: string, href: string): string | null {
  if (!/^(觀看影片|观看影片|Watch video|動画を見る|동영상 보기)$/i.test(label.trim())) return null
  const match = href.match(
    /^https:\/\/(?:(?:www\.|m\.)?youtube\.com\/watch\?v=|youtu\.be\/)([\w-]+)([&#?].*)?$/i
  )
  return match ? match[1] + (match[2] ?? '').replace(/^\?/, '&') : null
}
