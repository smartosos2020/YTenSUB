/**
 * WebView 信任边界（纯函数，便于单测）。
 *
 * react-native-webview 给所有 frame（"*"）注册了 ReactNativeWebView 桥，广告 iframe 或用户
 * 跳到的任意网站都能 postMessage。这里统一做：
 *  - 消息来源校验：只接受 https 的 youtube.com / *.youtube.com；
 *  - 按 kind 校验形状：videoId 必须是 11 位 YouTube ID，字幕地址只接受
 *    https://www.youtube.com/api/timedtext，未知 kind 丢弃；
 *  - 顶层导航白名单：只允许 https 的 YouTube / Google（含 accounts.google.com 登录），
 *    其余用外部浏览器打开。
 */

export const VIDEO_ID_RE = /^[\w-]{11}$/

/** 单条消息上限：探针/提取结果都很小，超长直接丢弃 */
const MAX_MESSAGE_CHARS = 64 * 1024

export function isValidVideoId(id: unknown): id is string {
  return typeof id === 'string' && VIDEO_ID_RE.test(id)
}

function parseHttpsUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string' || !raw) return null
  try {
    const u = new URL(raw)
    if (u.protocol !== 'https:' || u.username || u.password) return null
    if (u.port && u.port !== '443') return null
    return u
  } catch {
    return null
  }
}

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`)
}

export function isYouTubeHost(host: string): boolean {
  return hostMatches(host.toLowerCase(), 'youtube.com')
}

/** 消息来源（Android WebMessageListener 给的是 frame origin，回退桥给的是顶层 URL）必须是 YouTube */
export function isTrustedMessageSource(sourceUrl: unknown): boolean {
  const u = parseHttpsUrl(sourceUrl)
  return !!u && isYouTubeHost(u.hostname)
}

/** 字幕轨地址：只允许 https://www.youtube.com/api/timedtext?...，其余一律当作没有 */
export function sanitizeTimedTextUrl(raw: unknown): string | null {
  const u = parseHttpsUrl(raw)
  if (!u || u.hostname !== 'www.youtube.com' || u.pathname !== '/api/timedtext') return null
  return u.toString()
}

export interface TickMessage {
  kind: 'tick'
  videoId: string | null
  time: number
  duration: number
  paused: boolean
  ended: boolean
  rate: number
}

export interface ExtractPayload {
  ok: boolean
  videoId?: string
  title?: string
  channel?: string
  hasCaptions?: boolean
  enBaseUrl?: string | null
  zhBaseUrl?: string | null
}

export interface ExtractMessage {
  kind: 'extract'
  requestId: number
  payload: ExtractPayload
}

export interface DebugMessage {
  kind: 'dbg'
  msg: string
}

/** 网页全屏状态变化（fullscreenchange）或按需上报的当前状态 */
export interface FullscreenMessage {
  kind: 'fullscreen'
  active: boolean
}

export type BridgeMessage = TickMessage | ExtractMessage | DebugMessage | FullscreenMessage

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const nonNeg = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')

function parseTick(m: Record<string, unknown>): TickMessage | null {
  let videoId: string | null = null
  if (m.videoId !== null && m.videoId !== undefined && m.videoId !== '') {
    if (!isValidVideoId(m.videoId)) return null
    videoId = m.videoId
  }
  return {
    kind: 'tick',
    videoId,
    time: nonNeg(m.time),
    duration: nonNeg(m.duration),
    paused: typeof m.paused === 'boolean' ? m.paused : true,
    ended: m.ended === true,
    rate: typeof m.rate === 'number' && m.rate > 0 && m.rate <= 16 ? m.rate : 1
  }
}

function parseExtract(m: Record<string, unknown>): ExtractMessage | null {
  if (typeof m.requestId !== 'number' || !Number.isSafeInteger(m.requestId)) return null
  if (!isObj(m.payload) || typeof m.payload.ok !== 'boolean') return null
  const p = m.payload
  if (!p.ok) return { kind: 'extract', requestId: m.requestId, payload: { ok: false } }
  if (!isValidVideoId(p.videoId)) return null
  return {
    kind: 'extract',
    requestId: m.requestId,
    payload: {
      ok: true,
      videoId: p.videoId,
      title: text(p.title, 500),
      channel: text(p.channel, 200),
      hasCaptions: p.hasCaptions === true,
      enBaseUrl: sanitizeTimedTextUrl(p.enBaseUrl),
      zhBaseUrl: sanitizeTimedTextUrl(p.zhBaseUrl)
    }
  }
}

/** 解析并校验一条 WebView 消息；来源不可信 / 形状不对 / 未知 kind 一律返回 null */
export function parseBridgeMessage(sourceUrl: unknown, data: unknown): BridgeMessage | null {
  if (!isTrustedMessageSource(sourceUrl)) return null
  if (typeof data !== 'string' || data.length > MAX_MESSAGE_CHARS) return null
  let m: unknown
  try {
    m = JSON.parse(data)
  } catch {
    return null
  }
  if (!isObj(m)) return null
  switch (m.kind) {
    case 'tick':
      return parseTick(m)
    case 'extract':
      return parseExtract(m)
    case 'dbg':
      return { kind: 'dbg', msg: text(m.msg, 500) }
    case 'fullscreen':
      return typeof m.active === 'boolean' ? { kind: 'fullscreen', active: m.active } : null
    default:
      return null
  }
}

export type NavigationDecision = 'allow' | 'external' | 'block'

const TRUSTED_NAV_DOMAINS = ['youtube.com', 'youtu.be', 'google.com']

/**
 * 顶层导航策略：https 的 YouTube / Google 域（含 accounts.google.com 登录、consent 页）放行；
 * about:blank/srcdoc 放行；javascript:/data:/file: 等拦截；其余（外链、http、intent: 等）交给外部浏览器。
 */
export function navigationDecision(url: string): NavigationDecision {
  if (url === 'about:blank' || url === 'about:srcdoc') return 'allow'
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return 'block'
  }
  const scheme = u.protocol
  if (scheme === 'javascript:' || scheme === 'data:' || scheme === 'file:' || scheme === 'blob:' || scheme === 'content:') {
    return 'block'
  }
  if (scheme !== 'https:') return 'external'
  if (u.username || u.password) return 'block'
  const host = u.hostname.toLowerCase()
  return TRUSTED_NAV_DOMAINS.some((d) => hostMatches(host, d)) ? 'allow' : 'external'
}

/** 是否 Google 登录页（需要切换为普通 Chrome UA） */
export function isGoogleAuthUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && u.hostname.toLowerCase() === 'accounts.google.com'
  } catch {
    return false
  }
}

/** 登录回到 YouTube（https 且 youtube.com 域） */
export function isYouTubeUrl(url: string): boolean {
  const u = parseHttpsUrl(url)
  return !!u && isYouTubeHost(u.hostname)
}

/** 外部打开视频（精选/收藏页联动）用的 watch 地址；非法 id 返回 null */
export function watchUrl(videoId: string): string | null {
  return isValidVideoId(videoId) ? `https://www.youtube.com/watch?v=${videoId}` : null
}
