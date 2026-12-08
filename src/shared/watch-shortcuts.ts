/**
 * 观看页 / 本地页的播控快捷键映射（纯函数）。
 * 宿主文档的 keydown 由 useWatchShortcuts 调用；webview preload 只转发 R / S（见 TEXT_ENTRY_SELECTOR）。
 */

export type WatchAction = 'toggle-play' | 'back-5' | 'forward-5' | 'prev' | 'next' | 'toggle-loop' | 'toggle-slow'

export interface KeyInput {
  key: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  /** 焦点在输入框、可编辑区域或按钮里 */
  editable: boolean
  /** 焦点在 <video> 上：Space、←、→ 交给原生控件 */
  mediaFocused?: boolean
}

/** 正在输入文字的元素：快捷键不劫持 */
export const TEXT_ENTRY_SELECTOR = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'
/** 宿主侧另外跳过按钮（Space 在按钮上是"点击"） */
export const HOST_SKIP_SELECTOR = `${TEXT_ENTRY_SELECTOR}, button`

const ACTIONS = new Map<string, WatchAction>([
  [' ', 'toggle-play'],
  ['ArrowLeft', 'back-5'],
  ['ArrowRight', 'forward-5'],
  ['ArrowUp', 'prev'],
  ['ArrowDown', 'next'],
  ['r', 'toggle-loop'],
  ['R', 'toggle-loop'],
  ['s', 'toggle-slow'],
  ['S', 'toggle-slow']
])

/** 原生 <video> 控件自己会处理的键 */
const MEDIA_KEYS = new Set([' ', 'ArrowLeft', 'ArrowRight'])

/** 按键 → 播控动作；带修饰键（Alt+←/→ 留给后退 / 前进）或焦点在输入处时返回 null */
export function watchKey(e: KeyInput): WatchAction | null {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.editable) return null
  if (e.mediaFocused && MEDIA_KEYS.has(e.key)) return null
  return ACTIONS.get(e.key) ?? null
}
