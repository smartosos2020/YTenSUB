import { INNERTUBE_ANDROID_CLIENT_VERSION, INNERTUBE_KEY } from './innertube'

/**
 * 在 YouTube 页面主世界执行的提取脚本：桌面端经 webview.executeJavaScript 直接执行
 * EXTRACT_SCRIPT 取返回值；手机端（mobile/src/lib/extract.ts）把同一段 extractBody
 * 包一层 ReactNativeWebView.postMessage 回传。两端共用这一份提取规则。
 *
 * 视频信息和字幕轨地址统一走 innertube ANDROID 客户端接口：
 * 页面 ytInitialPlayerResponse 里的 timedtext baseUrl 需要 PO token，
 * 直接 fetch 会返回空响应，因此不再使用页面内的字幕轨地址。
 * 页面 player response 仅作为视频信息的兜底（pageFallback）。
 *
 * 字幕正文不在这里抓（2026-08 实测）：guest 浏览器上下文不带 cookie 请求 timedtext
 * 会被 YouTube 拖进慢车道（35s+），无浏览器指纹的原生请求只需亚秒。
 * 所以这里只返回 baseUrl，正文由桌面主进程 / 手机 RN 侧抓取。
 *
 * 注意：innertube 请求必须 credentials:'omit'——带登录 cookie 领到的 baseUrl
 * 与会话绑定，无 cookie 的原生请求再抓会 502。
 */

export interface ExtractBodyOptions {
  /**
   * innertube 请求失败时，是否用页面 window.ytInitialPlayerResponse 兜底视频信息
   * （只有标题/频道等，没有字幕轨）。桌面端开启；手机端关闭，失败直接 ok:false 交给重试。
   */
  pageFallback: boolean
}

/** innertube 失败时的页面兜底（仅视频信息与分类） */
const PAGE_FALLBACK = `
  if (!vd) {
    const pr2 = window.ytInitialPlayerResponse
    if (pr2 && pr2.videoDetails) vd = pr2.videoDetails
    if (pr2 && pr2.microformat && !ytCategory) {
      ytCategory = (pr2.microformat.playerMicroformatRenderer || {}).category || ''
    }
  }`

/**
 * 提取主体：一段 async 函数体（含 await / return），返回
 * { ok, videoId, title, channel, duration, channelAvatar, ytCategory, hasCaptions, enBaseUrl, zhBaseUrl }
 * 或 { ok: false, reason }。只用 ES2017 语法与浏览器标准 API，Electron guest 与 Android WebView 都能跑。
 */
export function extractBody({ pageFallback }: ExtractBodyOptions): string {
  return `
  const videoId = new URLSearchParams(location.search).get('v')
    || ((location.pathname.match(/\\/shorts\\/([\\w-]+)/) || [])[1])
  if (!videoId) return { ok: false, reason: 'no-video-id' }
  let vd = null
  let tracks = []
  let apiError = null
  let ytCategory = ''
  try {
    const res = await fetch('https://www.youtube.com/youtubei/v1/player?key=${INNERTUBE_KEY}', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify({
        context: { client: { clientName: 'ANDROID', clientVersion: '${INNERTUBE_ANDROID_CLIENT_VERSION}', androidSdkVersion: 34, hl: 'en' } },
        videoId
      })
    })
    const pr = await res.json()
    vd = pr.videoDetails || null
    tracks = ((pr.captions || {}).playerCaptionsTracklistRenderer || {}).captionTracks || []
    // YouTube 官方内容分类（自动打标签的免费基线）
    ytCategory = ((pr.microformat || {}).playerMicroformatRenderer || {}).category || ''
  } catch (e) {
    apiError = String(e)
  }${pageFallback ? PAGE_FALLBACK : ''}
  if (!vd) return { ok: false, reason: apiError || 'no-video-details', title: document.title }
  // 频道头像：player response 里没有，从页面 DOM 抓（所有者栏的头像 img）
  var avatarEl = document.querySelector('ytd-video-owner-renderer #avatar img')
    || document.querySelector('#owner img#img')
    || document.querySelector('#avatar img')
  var channelAvatar = avatarEl && avatarEl.src ? avatarEl.src : ''
  // 优先人工英文字幕，其次自动生成的英文字幕（kind === 'asr'）
  const ens = tracks.filter(t => (t.languageCode || '').toLowerCase().startsWith('en'))
  const en = ens.find(t => t.kind !== 'asr') || ens[0] || null
  // 中文字幕轨：人工优于自动生成，简体（Hans/CN/SG）优先
  const zhs = tracks.filter(t => (t.languageCode || '').toLowerCase().replace(/_/g, '-').startsWith('zh'))
  const zhScore = t => (t.kind === 'asr' ? 0 : 10) + (/hans|cn|sg/i.test(t.languageCode || '') ? 2 : 0)
  const zh = zhs.slice().sort((a, b) => zhScore(b) - zhScore(a))[0] || null
  return {
    ok: true,
    videoId: vd.videoId || videoId,
    title: vd.title || '',
    channel: vd.author || '',
    duration: Number(vd.lengthSeconds) || 0,
    channelAvatar: channelAvatar,
    ytCategory: ytCategory,
    hasCaptions: !!en,
    enBaseUrl: (en && en.baseUrl) || null,
    zhBaseUrl: (zh && zh.baseUrl) || null
  }
`
}

/** 桌面端：executeJavaScript 的返回值即提取结果（含页面兜底） */
export const EXTRACT_SCRIPT = `(async () => {${extractBody({ pageFallback: true })}})()`
