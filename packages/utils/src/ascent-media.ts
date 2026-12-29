interface AscentMedia {
  photos?: string[]
  youtube_url?: string | null
  instagram_url?: string | null
}

// 未變更的媒體不隨筆記送回，避免還原另一裝置已移除的資料。空陣列代表明確移除所有照片。
export function changedAscentMedia<T extends AscentMedia>(
  values: T,
  photos: string[],
  initial: AscentMedia = {}
): Omit<T, keyof AscentMedia> & AscentMedia {
  const { photos: _unused, youtube_url, instagram_url, ...fields } = values
  const before = initial.photos ?? []
  const changes: AscentMedia = {}
  if (photos.length !== before.length || photos.some((photo, i) => photo !== before[i])) {
    changes.photos = photos
  }
  const youtube = youtube_url?.trim() || null
  const instagram = instagram_url?.trim() || null
  if (youtube !== (initial.youtube_url?.trim() || null)) changes.youtube_url = youtube
  if (instagram !== (initial.instagram_url?.trim() || null)) changes.instagram_url = instagram
  return { ...fields, ...changes }
}

// 相對路徑必須完整吻合，才允許客戶端用登入憑證讀取照片。
export function isAscentPhotoRef(value: string): boolean {
  return /^\/ascents\/photos\/[a-f0-9]{32}$/.test(value)
}
