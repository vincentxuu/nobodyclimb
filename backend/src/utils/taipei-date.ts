/** 台灣時間的今天（yyyy-MM-dd），與 Worker 所在時區無關 */
export function taipeiToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(now)
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

/**
 * 給 agent 的今天日期指示。模型不知道現在日期，沒有這段時會把「明年六月」「這個月」
 * 換算成訓練資料年份（曾在 preview 草稿填出已過去的 2025-06-30）
 */
export function buildTodayDirective(now: Date = new Date()): string {
  const today = taipeiToday(now)
  const weekday = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    weekday: 'short',
  }).format(now)
  const index = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(weekday)
  return `今天是 ${today}（星期${WEEKDAYS[index]}，台灣時間）。使用者提到今天、明天、這個月、下個月、明年等相對日期時，一律以此換算成實際日期，不要使用其他年份。`
}
