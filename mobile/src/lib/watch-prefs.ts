/** 观看页布局偏好（英/双、网页高度占比、字幕区折叠）：纯逻辑，不依赖 react-native */
export interface WatchPrefs {
  showZh: boolean
  /** 网页高度占比；null = 现有默认（240px） */
  ratio: number | null
  collapsed: boolean
}

export const WATCH_PREFS_KEY = 'ytensub:watch-prefs'

export const DEFAULT_WATCH_PREFS: WatchPrefs = { showZh: true, ratio: null, collapsed: false }

/** 逐字段校验：任何一项不合法都只回落该项的默认值 */
export function parseWatchPrefs(raw: string | null): WatchPrefs {
  if (!raw) return { ...DEFAULT_WATCH_PREFS }
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return { ...DEFAULT_WATCH_PREFS }
  }
  if (typeof v !== 'object' || v === null) return { ...DEFAULT_WATCH_PREFS }
  const o = v as Record<string, unknown>
  const ratio = typeof o.ratio === 'number' && Number.isFinite(o.ratio) && o.ratio >= 0.1 && o.ratio <= 0.9 ? o.ratio : null
  return {
    showZh: typeof o.showZh === 'boolean' ? o.showZh : DEFAULT_WATCH_PREFS.showZh,
    ratio,
    collapsed: typeof o.collapsed === 'boolean' ? o.collapsed : DEFAULT_WATCH_PREFS.collapsed
  }
}

/** 读取失败 → 默认值 */
export async function loadWatchPrefs(read: () => Promise<string | null>): Promise<WatchPrefs> {
  try {
    return parseWatchPrefs(await read())
  } catch {
    return { ...DEFAULT_WATCH_PREFS }
  }
}

/** 写入失败静默 */
export async function saveWatchPrefs(p: WatchPrefs, write: (v: string) => Promise<void>): Promise<void> {
  try {
    await write(JSON.stringify(p))
  } catch {
    /* 偏好丢失不影响使用 */
  }
}
