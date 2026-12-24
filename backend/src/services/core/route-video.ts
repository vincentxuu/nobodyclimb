// 在排序與 LIMIT 前排除無效 ID，避免新資料遮住較早的有效影片。影片表別名固定為 v。
export const VALID_YOUTUBE_ID_SQL =
  "v.youtube_id != '' AND v.youtube_id NOT GLOB '*[^a-zA-Z0-9_-]*'"
