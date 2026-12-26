/**
 * 岩場／岩館「說明文字」的多語系對照層
 *
 * 頁面顯示的岩場與岩館資料來自後端 API（中文）。日文與英文說明放在
 * `src/data/i18n/{en,ja,ko,zh-CN}/` 的對照檔，以 id 為 key，依語系動態載入後覆蓋到 API 資料上。
 *
 * 取值順序：ja → 日文 → 英文 → 中文；ko → 韓文 → 英文 → 中文；en → 英文 → 中文；
 * zh-CN → 簡中（由 scripts/i18n/gen-zh-cn.mjs 從繁中產生）→ 中文；zh → 中文。
 *
 * 每筆對照都帶著翻譯當下的中文原文（`zh`）。只有在目前的中文與原文完全相同時才套用譯文，
 * 中文被改過（例如新增封閉、落石公告）就退回中文，避免顯示過期的譯文。
 */

import type { AdaptedCragDetail, AdaptedRouteDetail } from '@/lib/adapters/crag-adapter'
import type { CragArea, CragRoute } from '@/lib/crag-data'
import type { GymDetailData } from '@/lib/gym-data'

export type DataLocale = 'zh' | 'zh-CN' | 'en' | 'ja' | 'ko'

/** 一筆對照：翻譯當下的中文原文與譯文 */
export interface OverlayEntry {
  zh: string
  text: string
}

type OverlayFields = Record<string, OverlayEntry | undefined>

export interface CragOverlay {
  /** 岩場層級欄位（description、approach、parking、liveVideoTitle、liveVideoDescription） */
  crag?: OverlayFields
  /** 交通方式說明（沒有 id，以中文原文比對） */
  transportation?: OverlayEntry[]
  areas?: Record<string, OverlayFields | undefined>
  routes?: Record<string, OverlayFields | undefined>
}

export interface GymOverlay {
  gyms?: Record<string, OverlayFields | undefined>
}

/** 岩場名稱與地址（列表頁、詳情頁共用，檔案很小，不必載入整份岩場對照檔） */
export interface CragNamesOverlay {
  crags?: Record<string, { name?: OverlayEntry; location?: OverlayEntry } | undefined>
}

type OverlayLocale = Exclude<DataLocale, 'zh'>
type Loader<T> = () => Promise<T>

const asOverlay =
  <T>(load: () => Promise<{ default: unknown }>): Loader<T> =>
  () =>
    load().then((m) => m.default as T)

// 逐檔列出 import，讓 bundler 能依「語系 × 岩場」拆 chunk：只下載當前頁面需要的那一份
const cragLoaders: Record<OverlayLocale, Record<string, Loader<CragOverlay>>> = {
  ja: {
    longdong: asOverlay(() => import('@/data/i18n/ja/crags/longdong.json')),
    kenting: asOverlay(() => import('@/data/i18n/ja/crags/kenting.json')),
    shoushan: asOverlay(() => import('@/data/i18n/ja/crags/shoushan.json')),
    guanziling: asOverlay(() => import('@/data/i18n/ja/crags/guanziling.json')),
    defulan: asOverlay(() => import('@/data/i18n/ja/crags/defulan.json')),
  },
  en: {
    longdong: asOverlay(() => import('@/data/i18n/en/crags/longdong.json')),
    kenting: asOverlay(() => import('@/data/i18n/en/crags/kenting.json')),
    shoushan: asOverlay(() => import('@/data/i18n/en/crags/shoushan.json')),
    guanziling: asOverlay(() => import('@/data/i18n/en/crags/guanziling.json')),
    defulan: asOverlay(() => import('@/data/i18n/en/crags/defulan.json')),
  },
  ko: {
    longdong: asOverlay(() => import('@/data/i18n/ko/crags/longdong.json')),
    kenting: asOverlay(() => import('@/data/i18n/ko/crags/kenting.json')),
    shoushan: asOverlay(() => import('@/data/i18n/ko/crags/shoushan.json')),
    guanziling: asOverlay(() => import('@/data/i18n/ko/crags/guanziling.json')),
    defulan: asOverlay(() => import('@/data/i18n/ko/crags/defulan.json')),
  },
  'zh-CN': {
    longdong: asOverlay(() => import('@/data/i18n/zh-CN/crags/longdong.json')),
    kenting: asOverlay(() => import('@/data/i18n/zh-CN/crags/kenting.json')),
    shoushan: asOverlay(() => import('@/data/i18n/zh-CN/crags/shoushan.json')),
    guanziling: asOverlay(() => import('@/data/i18n/zh-CN/crags/guanziling.json')),
    defulan: asOverlay(() => import('@/data/i18n/zh-CN/crags/defulan.json')),
  },
}

const gymLoaders: Record<OverlayLocale, Loader<GymOverlay>> = {
  ja: asOverlay(() => import('@/data/i18n/ja/gyms.json')),
  en: asOverlay(() => import('@/data/i18n/en/gyms.json')),
  ko: asOverlay(() => import('@/data/i18n/ko/gyms.json')),
  'zh-CN': asOverlay(() => import('@/data/i18n/zh-CN/gyms.json')),
}

const cragNameLoaders: Record<OverlayLocale, Loader<CragNamesOverlay>> = {
  ja: asOverlay(() => import('@/data/i18n/ja/crag-names.json')),
  en: asOverlay(() => import('@/data/i18n/en/crag-names.json')),
  ko: asOverlay(() => import('@/data/i18n/ko/crag-names.json')),
  'zh-CN': asOverlay(() => import('@/data/i18n/zh-CN/crag-names.json')),
}

/** 各語系的退回順序（不含最後的中文） */
const FALLBACK_CHAIN: Record<DataLocale, OverlayLocale[]> = {
  zh: [],
  en: ['en'],
  ja: ['ja', 'en'],
  ko: ['ko', 'en'],
  // 簡中由繁中自動轉換（scripts/i18n/gen-zh-cn.mjs），沒有對照時直接退回繁中
  'zh-CN': ['zh-CN'],
}

export function toDataLocale(locale: string): DataLocale {
  return locale === 'ja' || locale === 'en' || locale === 'ko' || locale === 'zh-CN' ? locale : 'zh'
}

async function loadChain<T>(
  locale: string,
  pick: (l: OverlayLocale) => Loader<T> | undefined
): Promise<T[]> {
  const loaded = await Promise.all(
    FALLBACK_CHAIN[toDataLocale(locale)].map(async (l) => {
      const load = pick(l)
      if (!load) return null
      try {
        return await load()
      } catch (error) {
        // 對照檔載入失敗時退回中文，不讓整頁壞掉
        console.error(`Failed to load ${l} data overlay:`, error)
        return null
      }
    })
  )
  return loaded.filter((o): o is Awaited<T> => o !== null)
}

/** 依語系載入岩場對照檔（依退回順序排列；zh 回傳空陣列） */
export function loadCragOverlays(locale: string, cragId: string): Promise<CragOverlay[]> {
  return loadChain(locale, (l) => cragLoaders[l][cragId])
}

/**
 * 依語系載入岩場名稱對照檔。
 * 繁中、簡中頁的副標要顯示英文名（Long Dong），所以退回鏈最後都接上 en。
 */
export function loadCragNameOverlays(locale: string): Promise<CragNamesOverlay[]> {
  const dataLocale = toDataLocale(locale)
  const chain: OverlayLocale[] =
    dataLocale === 'zh'
      ? ['en']
      : dataLocale === 'zh-CN'
        ? ['zh-CN', 'en']
        : FALLBACK_CHAIN[dataLocale]
  return Promise.all(
    chain.map((l) =>
      cragNameLoaders[l]().catch((error) => {
        console.error(`Failed to load ${l} crag names:`, error)
        return null
      })
    )
  ).then((list) => list.filter((o): o is CragNamesOverlay => o !== null))
}

export interface LocalizedCragName {
  /** 主標：當前語系的名稱 */
  name: string
  /** 副標：繁中／簡中／日文頁顯示英文名，英文／韓文頁顯示原文（到現場對得上路標） */
  secondaryName: string
  /** 當前語系的地址 */
  location: string
}

/**
 * 岩場名稱與地址的在地化：主標用當前語系、副標並列原文或英文名。
 * 以中文原文比對，原文變了（資料更新）就退回原文，不會顯示過期譯名。
 */
export function localizeCragName(
  overlays: CragNamesOverlay[],
  cragId: string,
  locale: string,
  zhName: string,
  zhLocation: string
): LocalizedCragName {
  const dataLocale = toDataLocale(locale)
  const pick = (field: 'name' | 'location', zh: string, from: CragNamesOverlay[]) =>
    resolve(from, zh, (o) => o.crags?.[cragId]?.[field])

  if (dataLocale === 'zh') {
    const en = pick('name', zhName, overlays)
    return { name: zhName, secondaryName: en !== zhName ? en : '', location: zhLocation }
  }
  const name = pick('name', zhName, overlays)
  const location = pick('location', zhLocation, overlays)
  // 英文、韓文讀者看不懂漢字原名，但到現場要對照路標，所以副標放原文；
  // 簡中、日文讀者看得懂漢字，副標放英文名。
  const showOriginal = dataLocale === 'en' || dataLocale === 'ko'
  let secondaryName = ''
  if (showOriginal) secondaryName = name !== zhName ? zhName : ''
  else secondaryName = cragNameEn(overlays, cragId, zhName)
  // 本語系對照檔缺漏、退回英文名時，主副標會相同，不重複顯示
  if (secondaryName === name) secondaryName = ''
  return { name, secondaryName, location }
}

/** 退回鏈最後一份（en）的英文名；沒有或對不上原文就不顯示 */
function cragNameEn(overlays: CragNamesOverlay[], cragId: string, zhName: string): string {
  const last = overlays[overlays.length - 1]
  const entry = last?.crags?.[cragId]?.name
  if (!entry || entry.zh.trim() !== zhName.trim()) return ''
  return /[\u3400-\u9fff]/.test(entry.text) ? '' : entry.text
}

/** 依語系載入岩館對照檔（依退回順序排列；zh 回傳空陣列） */
export function loadGymOverlays(locale: string): Promise<GymOverlay[]> {
  return loadChain(locale, (l) => gymLoaders[l])
}

// ============ 取值 ============

function resolve<T>(
  overlays: T[],
  zh: string | null | undefined,
  getEntry: (overlay: T) => OverlayEntry | undefined
): string {
  if (!zh) return zh ?? ''
  const source = zh.trim()
  for (const overlay of overlays) {
    const entry = getEntry(overlay)
    if (entry?.text && entry.zh.trim() === source) return entry.text
  }
  return zh
}

function resolveOptional<T>(
  overlays: T[],
  zh: string | null | undefined,
  getEntry: (overlay: T) => OverlayEntry | undefined
): string | undefined {
  return zh ? resolve(overlays, zh, getEntry) : (zh ?? undefined)
}

/** 岩場層級的文字沒有穩定 id（交通方式是陣列），直接以中文原文比對 */
function findCragText(overlay: CragOverlay, zh: string): OverlayEntry | undefined {
  const source = zh.trim()
  const fields = Object.values(overlay.crag ?? {})
  return [...fields, ...(overlay.transportation ?? [])].find((entry) => entry?.zh.trim() === source)
}

/** 岩場層級文字（說明、停車、進場、交通方式、即時影像標題等） */
export function localizeCragText(overlays: CragOverlay[], zh: string | null | undefined): string {
  return resolve(overlays, zh, (o) => (zh ? findCragText(o, zh) : undefined))
}

export function localizeAreaDescription(
  overlays: CragOverlay[],
  areaId: string,
  zh: string | null | undefined,
  /** 資料既有的英文說明（API 的 description_en） */
  existingEn?: string | null,
  locale?: string
): string {
  // 英文頁優先用資料既有的英文欄位
  if (zh && existingEn && locale === 'en') return existingEn
  return resolve(overlays, zh, (o) => o.areas?.[areaId]?.description)
}

type RouteTextField = 'description' | 'protection' | 'tips'

export function localizeRouteText(
  overlays: CragOverlay[],
  routeId: string,
  field: RouteTextField,
  zh: string | null | undefined
): string {
  return resolve(overlays, zh, (o) => o.routes?.[routeId]?.[field])
}

// ============ 套用到頁面用的資料結構 ============

/**
 * 岩區、路線名稱依語系決定主名與副名。
 * 英文、韓文讀者看不懂漢字，以英文名為主、原名為輔（到現場對得上路線圖與路標）；
 * 繁中、簡中、日文讀者看得懂漢字，維持原名為主、英文名為輔。
 * 回傳的 secondary 放回原本的英文名欄位，元件在副名與主名不同時才會顯示。
 */
export function localizeNamePair(
  locale: string,
  name: string,
  nameEn: string | null | undefined
): { primary: string; secondary: string } {
  const en = nameEn?.trim() ?? ''
  const dataLocale = toDataLocale(locale)
  if ((dataLocale === 'en' || dataLocale === 'ko') && en && en !== name) {
    return { primary: en, secondary: name }
  }
  return { primary: name, secondary: en }
}

export function localizeCragAreas(
  areas: CragArea[],
  overlays: CragOverlay[],
  locale: string
): CragArea[] {
  return areas.map((area) => {
    const names = localizeNamePair(locale, area.name, area.nameEn)
    return {
      ...area,
      name: names.primary,
      nameEn: names.secondary,
      description:
        area.description && overlays.length > 0
          ? localizeAreaDescription(overlays, area.id, area.description, area.descriptionEn, locale)
          : area.description,
    }
  })
}

export function localizeCragDetail(
  crag: AdaptedCragDetail,
  overlays: CragOverlay[],
  locale: string
): AdaptedCragDetail {
  if (overlays.length === 0)
    return { ...crag, areas: localizeCragAreas(crag.areas, overlays, locale) }
  return {
    ...crag,
    description: localizeCragText(overlays, crag.description),
    parking: localizeCragText(overlays, crag.parking),
    liveVideoTitle: crag.liveVideoTitle
      ? localizeCragText(overlays, crag.liveVideoTitle)
      : crag.liveVideoTitle,
    liveVideoDescription: crag.liveVideoDescription
      ? localizeCragText(overlays, crag.liveVideoDescription)
      : crag.liveVideoDescription,
    transportation: crag.transportation.map((item) => ({
      ...item,
      description: localizeCragText(overlays, item.description),
    })),
    areas: localizeCragAreas(crag.areas, overlays, locale),
  }
}

export function localizeCragRoutes(
  routes: CragRoute[],
  overlays: CragOverlay[],
  locale: string
): CragRoute[] {
  return routes.map((route) => {
    const names = localizeNamePair(locale, route.name, route.nameEn)
    const named = { ...route, name: names.primary, nameEn: names.secondary }
    if (overlays.length === 0) return named
    return localizeRouteTexts(named, overlays)
  })
}

function localizeRouteTexts(route: CragRoute, overlays: CragOverlay[]): CragRoute {
  return {
    ...route,
    description: resolveOptional(
      overlays,
      route.description,
      (o) => o.routes?.[route.id]?.description
    ),
    protection: resolveOptional(
      overlays,
      route.protection,
      (o) => o.routes?.[route.id]?.protection
    ),
    tips: resolveOptional(overlays, route.tips, (o) => o.routes?.[route.id]?.tips),
  }
}

export function localizeRouteDetail<T extends AdaptedRouteDetail>(
  route: T,
  overlays: CragOverlay[],
  locale: string
): T {
  const names = localizeNamePair(locale, route.name, route.englishName)
  const named = { ...route, name: names.primary, englishName: names.secondary }
  if (overlays.length === 0) return named
  return {
    ...named,
    description: localizeRouteText(overlays, route.id, 'description', route.description),
    protection: localizeRouteText(overlays, route.id, 'protection', route.protection),
    tips: localizeRouteText(overlays, route.id, 'tips', route.tips),
  }
}

export function localizeGymDetail(gym: GymDetailData, overlays: GymOverlay[]): GymDetailData {
  if (overlays.length === 0) return gym
  const text = (field: string, zh: string | null | undefined) =>
    resolve(overlays, zh, (o) => o.gyms?.[gym.id]?.[field])
  const optional = (field: string, zh: string | null | undefined) =>
    resolveOptional(overlays, zh, (o) => o.gyms?.[gym.id]?.[field])

  return {
    ...gym,
    description: text('description', gym.description),
    notes: text('notes', gym.notes),
    pricing: { ...gym.pricing, notes: optional('pricingNotes', gym.pricing.notes) },
    transportation: {
      mrt: optional('mrt', gym.transportation.mrt),
      bus: optional('bus', gym.transportation.bus),
      train: optional('train', gym.transportation.train),
      parking: optional('parking', gym.transportation.parking),
    },
  }
}
