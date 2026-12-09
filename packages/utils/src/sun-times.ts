/**
 * 依經緯度計算日出、日落與民用暮光結束（天黑）時間。
 *
 * 公式取自 Astronomy Answers「Position of the Sun」（Louis Strous）的近似算法，
 * 與 CWA 公布的縣市日出日沒時刻相差約 1 分鐘內。不依賴第三方套件。
 * https://www.aa.quae.nl/en/reken/zonpositie.html
 */

const RAD = Math.PI / 180
const DAY_MS = 86_400_000
const J1970 = 2_440_588
const J2000 = 2_451_545
const J0 = 0.0009
const OBLIQUITY = RAD * 23.4397

// 太陽中心在地平線下的角度：日出日落含大氣折射與太陽半徑；民用曙暮光為 6°
const SUNRISE_ANGLE = -0.833
const CIVIL_TWILIGHT_ANGLE = -6

const toDays = (date: Date) => date.getTime() / DAY_MS - 0.5 + J1970 - J2000
const fromJulian = (j: number) => new Date((j + 0.5 - J1970) * DAY_MS)

const solarMeanAnomaly = (d: number) => RAD * (357.5291 + 0.98560028 * d)

function eclipticLongitude(m: number) {
  const center = RAD * (1.9148 * Math.sin(m) + 0.02 * Math.sin(2 * m) + 0.0003 * Math.sin(3 * m))
  const perihelion = RAD * 102.9372
  return m + center + perihelion + Math.PI
}

const declination = (l: number) => Math.asin(Math.sin(l) * Math.sin(OBLIQUITY))

const approxTransit = (hourAngle: number, lw: number, n: number) =>
  J0 + (hourAngle + lw) / (2 * Math.PI) + n

const solarTransit = (ds: number, m: number, l: number) =>
  J2000 + ds + 0.0053 * Math.sin(m) - 0.0069 * Math.sin(2 * l)

/** 台灣時間的日期（yyyy-MM-dd），與執行環境的時區無關 */
export function taipeiDateString(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(now)
}

export interface SunTimes {
  sunrise: Date | null
  sunset: Date | null
  /** 民用暮光結束：太陽在地平線下 6°，之後沒有頭燈就看不清楚路 */
  civilDusk: Date | null
}

/**
 * @param date 要計算的那一天（台灣時間的日期，yyyy-MM-dd）
 * 極區永晝、永夜時對應的時間為 null（台灣不會發生）
 */
export function getSunTimes(date: string, latitude: number, longitude: number): SunTimes {
  // 以台灣時間當天中午為基準，找出最接近的太陽過中天
  const noon = new Date(`${date}T12:00:00+08:00`)
  const lw = RAD * -longitude
  const phi = RAD * latitude

  const n = Math.round(toDays(noon) - J0 - lw / (2 * Math.PI))
  const ds = approxTransit(0, lw, n)
  const m = solarMeanAnomaly(ds)
  const l = eclipticLongitude(m)
  const dec = declination(l)
  const jNoon = solarTransit(ds, m, l)

  const setJulian = (angle: number) => {
    const cosH =
      (Math.sin(RAD * angle) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec))
    if (cosH < -1 || cosH > 1) return null
    return solarTransit(approxTransit(Math.acos(cosH), lw, n), m, l)
  }

  const jSet = setJulian(SUNRISE_ANGLE)
  const jDusk = setJulian(CIVIL_TWILIGHT_ANGLE)

  return {
    sunrise: jSet === null ? null : fromJulian(jNoon - (jSet - jNoon)),
    sunset: jSet === null ? null : fromJulian(jSet),
    civilDusk: jDusk === null ? null : fromJulian(jDusk),
  }
}
