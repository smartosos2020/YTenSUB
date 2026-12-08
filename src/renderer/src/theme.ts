import { Theme } from '../../shared/types'
import { ACCENT_KEYS, ACCENT_LABELS, accentSwatch, palette, paletteCssVars } from '../../shared/design-tokens'

/** 'system' 主题解析为实际明暗 */
export function resolveTheme(theme: Theme): 'night' | 'day' {
  if (theme !== 'system') return theme
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day'
}

/** 强调色选项（设置页色点）：顺序、名称与色值都取 design-tokens */
export const ACCENTS: { key: string; label: string; dot: string }[] = ACCENT_KEYS.map((key) => ({
  key,
  label: ACCENT_LABELS[key],
  dot: accentSwatch(key)
}))

/** 上次应用的主题组合：下次启动首帧前读取，避免先按默认值渲染再跳变 */
export const THEME_CACHE_KEY = 'ytensub:theme-cache'

export function readThemeCache(): { theme: Theme; accent: string } | null {
  try {
    const v = JSON.parse(localStorage.getItem(THEME_CACHE_KEY) ?? 'null') as {
      theme?: unknown
      accent?: unknown
    } | null
    if (!v || typeof v.accent !== 'string') return null
    if (v.theme !== 'night' && v.theme !== 'day' && v.theme !== 'system') return null
    return { theme: v.theme, accent: v.accent }
  } catch {
    return null
  }
}

/** 把主题和强调色写到 <html>：data-theme 驱动 dark 变体，--yt-* 变量给所有颜色工具类 */
export function applyTheme(theme: Theme, accent?: string): void {
  const resolved = resolveTheme(theme)
  document.documentElement.dataset.theme = resolved
  const el = document.documentElement
  // 设计变量（--yt-*，Tailwind @theme inline 读取）；未知强调色由 palette 回落到蓝色
  for (const [name, value] of Object.entries(paletteCssVars(palette(resolved, accent ?? 'blue')))) {
    el.style.setProperty(name, value)
  }
  el.style.colorScheme = resolved === 'night' ? 'dark' : 'light'
  try {
    localStorage.setItem(THEME_CACHE_KEY, JSON.stringify({ theme, accent: accent ?? 'blue' }))
  } catch {
    // 存储不可用时只是下次启动少一次预热
  }
}
