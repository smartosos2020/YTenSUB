import type { NavigateFunction } from 'react-router-dom'

/**
 * "打开视频"命令：跳转 /browse?v=... 时在 location.state 里带一次性 nonce。
 * BrowsePage 常驻挂载，按 nonce 变化调用 webview.loadURL 加载目标视频；
 * 这样同一视频重复打开（中途在 YouTube 内点去了别的视频）也能生效，且不重挂载 webview、
 * 不丢 webview 的后退/前进历史。参照 ResourcesPage → LocalPage 的 downloadRequest 模式。
 */
export interface OpenVideoState {
  openVideo: string
  /** 可选起播秒数 */
  t?: number
}

let seq = 0

function nextNonce(): string {
  seq += 1
  return `${Date.now().toString(36)}-${seq}`
}

/** 跳转浏览页并打开视频（每次调用都是新命令，即使 videoId 相同） */
export function openVideoInBrowse(navigate: NavigateFunction, videoId: string, t?: number): void {
  const state: OpenVideoState = { openVideo: nextNonce(), ...(t !== undefined ? { t } : {}) }
  const query = `v=${encodeURIComponent(videoId)}` + (t !== undefined ? `&t=${Math.floor(t)}` : '')
  navigate(`/browse?${query}`, { state })
}

/** 从 location.state 读取打开视频命令的 nonce；不是该命令时返回 null */
export function readOpenVideoNonce(state: unknown): string | null {
  if (!state || typeof state !== 'object') return null
  const nonce = (state as Partial<OpenVideoState>).openVideo
  return typeof nonce === 'string' && nonce ? nonce : null
}

/** 由 /browse 的查询参数构造 YouTube 地址；无 v 时回到首页 */
export function browseUrlFromParams(params: URLSearchParams): string {
  const v = params.get('v')
  if (!v) return 'https://www.youtube.com'
  const t = Number(params.get('t'))
  return (
    `https://www.youtube.com/watch?v=${encodeURIComponent(v)}` +
    (params.get('t') && Number.isFinite(t) ? `&t=${t}s` : '')
  )
}
