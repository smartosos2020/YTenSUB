/**
 * 注入 YouTube 页面的脚本（WebView 主世界）。
 *
 * 视频信息/字幕轨地址的提取规则与桌面端共用 src/shared/extract.ts（innertube ANDROID
 * 客户端接口，credentials:'omit'：不带 cookie 领到的地址未绑定会话，App 侧直接 fetch 才可用）。
 * 字幕正文不在页面里抓，只回传 baseUrl，由 RN 侧全局 fetch（无浏览器指纹、无 cookie）抓取正文。
 * 本文件只保留手机端专属：ReactNativeWebView 回传包装、进度探针、播放/暂停/画质控制等。
 */
import { extractBody } from '../../../src/shared/extract'

/** 提取主体：innertube 失败不用页面兜底，直接 ok:false 交给 BrowseScreen 重试 */
const MOBILE_EXTRACT_BODY = extractBody({ pageFallback: false })

/** 是否开发构建（node 单测环境没有 __DEV__ 全局） */
const IS_DEV = typeof __DEV__ !== 'undefined' && __DEV__

/** 仅开发构建注入：包装 pause() 抓调用方堆栈（release 不收集页面堆栈） */
const PAUSE_STACK_DIAG = `
  try {
    var origPause = HTMLMediaElement.prototype.pause
    HTMLMediaElement.prototype.pause = function() {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        kind: 'dbg', msg: 'pause-called', stack: (new Error().stack || '').slice(0, 400)
      }))
      return origPause.apply(this, arguments)
    }
  } catch (e) {}
`

/** 上报网页当前是否全屏：{ kind:'fullscreen', active }（返回键据此先退出全屏） */
const POST_FULLSCREEN = `function() {
  window.ReactNativeWebView.postMessage(JSON.stringify({
    kind: 'fullscreen',
    active: !!(document.fullscreenElement || document.webkitFullscreenElement)
  }))
}`

/** 监听全屏变化（标准与 webkit 前缀事件都监听，重复上报无害）；监听失败不影响探针其余部分 */
const FULLSCREEN_WATCH = `
  try {
    var postFullscreen = ${POST_FULLSCREEN}
    document.addEventListener('fullscreenchange', postFullscreen)
    document.addEventListener('webkitfullscreenchange', postFullscreen)
  } catch (e) {}
`

/** 常驻探针：250ms 上报播放进度、当前 videoId 与是否播完（SPA 导航不刷新页面，靠轮询发现换视频）；
 *  另监听网页全屏变化。debug=true 时另带诊断：包装 pause() 抓调用方堆栈 */
export function probeScript(debug: boolean): string {
  return `
(function() {
  if (window.__ytensubProbe) return
  window.__ytensubProbe = true
${debug ? PAUSE_STACK_DIAG : ''}${FULLSCREEN_WATCH}
  setInterval(function() {
    var m = location.pathname === '/watch'
      ? new URLSearchParams(location.search).get('v')
      : (location.pathname.match(/\\/shorts\\/([\\w-]+)/) || [])[1]
    var v = document.querySelector('video')
    window.ReactNativeWebView.postMessage(JSON.stringify({
      kind: 'tick',
      videoId: m || null,
      url: location.href,
      time: v ? v.currentTime : 0,
      duration: v ? (v.duration || 0) : 0,
      paused: v ? v.paused : true,
      ended: v ? !!v.ended : false,
      rate: v ? v.playbackRate : 1
    }))
  }, 250)
})()
`
}

export const PROBE_SCRIPT = probeScript(IS_DEV)

/** 带结果回传的 play()：autoplay 策略拦截会 reject，原因 postMessage 回来；
 *  另挂 pause 事件监听（任何路径的暂停都会触发，包括内部路径），并回报元素状态 */
export const PLAY_DIAG_SCRIPT = `(function(){
  var v = document.querySelector('video')
  if (!v) { window.ReactNativeWebView.postMessage(JSON.stringify({ kind: 'dbg', msg: 'no-video' })); return }
  if (!v.__dbgPause) {
    v.__dbgPause = true
    v.addEventListener('pause', function() {
      window.ReactNativeWebView.postMessage(JSON.stringify({ kind: 'dbg', msg: 'pause-event t=' + v.currentTime.toFixed(2) }))
    })
  }
  v.play().then(function() {
    setTimeout(function() {
      window.ReactNativeWebView.postMessage(JSON.stringify({ kind: 'dbg', msg: 'play-ok; 300ms后: paused=' + v.paused + ' t=' + v.currentTime.toFixed(2) + ' readyState=' + v.readyState + ' videos=' + document.querySelectorAll('video').length }))
    }, 300)
  }).catch(function(e) {
    window.ReactNativeWebView.postMessage(JSON.stringify({ kind: 'dbg', msg: 'play-fail: ' + e.name + ' | ' + e.message }))
  })
})()`

/** 包装成可注入形态：执行共享提取主体并 postMessage 回传 { kind:'extract', requestId, payload } */
export function extractScript(requestId: number): string {
  return `(async function() {
  try {
    var payload = await (async function() { ${MOBILE_EXTRACT_BODY} })()
    window.ReactNativeWebView.postMessage(JSON.stringify({ kind: 'extract', requestId: ${JSON.stringify(requestId)}, payload: payload }))
  } catch (e) {
    window.ReactNativeWebView.postMessage(JSON.stringify({ kind: 'extract', requestId: ${JSON.stringify(requestId)}, payload: { ok: false, reason: String(e) } }))
  }
})()
`
}

/** 暂停 / 恢复播放（点词翻译时暂停，关闭弹窗恢复；带回执便于排查后台注入是否执行） */
export const PAUSE_SCRIPT = `(function(){ var v = document.querySelector('video'); if (v) v.pause(); window.ReactNativeWebView.postMessage(JSON.stringify({ kind: 'dbg', msg: 'ack pause' })) })()`
export const PLAY_SCRIPT = `(function(){ var v = document.querySelector('video'); if (v) v.play(); window.ReactNativeWebView.postMessage(JSON.stringify({ kind: 'dbg', msg: 'ack play' })) })()`

/** 可见性伪装：App 进后台后 YouTube 仍认为页面可见（息屏播放的关键之一） */
export const VISIBILITY_SPOOF = `
(function() {
  try {
    Object.defineProperty(document, 'visibilityState', { get: function() { return 'visible' } })
    Object.defineProperty(document, 'hidden', { get: function() { return false } })
    document.addEventListener('visibilitychange', function(e) { e.stopImmediatePropagation() }, true)
  } catch (e) {}
})()
true
`

/** 后台降画质：压到 144p（只省视频流流量，音频不受影响）；记住原清晰度供恢复 */
export const QUALITY_LOW_SCRIPT = `(function(){
  var p = document.getElementById('movie_player')
  if (!p || !p.setPlaybackQualityRange) return
  try {
    window.__ytq = p.getPlaybackQuality ? p.getPlaybackQuality() : 'auto'
    p.setPlaybackQualityRange('tiny', 'tiny')
    window.ReactNativeWebView.postMessage(JSON.stringify({ kind: 'dbg', msg: 'quality->tiny (was ' + window.__ytq + ')' }))
  } catch (e) {}
})()`

/** 回前台恢复原清晰度（auto 则恢复全范围自适应） */
export const QUALITY_RESTORE_SCRIPT = `(function(){
  var p = document.getElementById('movie_player')
  if (!p || !p.setPlaybackQualityRange) return
  try {
    var q = window.__ytq || 'auto'
    if (q === 'auto') {
      p.setPlaybackQualityRange('tiny', 'highres')
      if (p.setPlaybackQuality) p.setPlaybackQuality('auto')
    } else {
      p.setPlaybackQualityRange(q, q)
    }
    window.ReactNativeWebView.postMessage(JSON.stringify({ kind: 'dbg', msg: 'quality->' + q }))
  } catch (e) {}
})()`

/** 按需上报当前全屏状态（导航后重新确认：SPA 换视频时全屏可能仍在） */
export const FULLSCREEN_REPORT_SCRIPT = `(function(){ try { (${POST_FULLSCREEN})() } catch (e) {} })(); true`

/** 退出网页全屏（视频继续播放）；不支持或不在全屏时静默，Promise 拒绝也接住 */
export const EXIT_FULLSCREEN_SCRIPT = `(function(){
  try {
    var d = document
    var r = d.exitFullscreen ? d.exitFullscreen() : (d.webkitExitFullscreen ? d.webkitExitFullscreen() : null)
    if (r && typeof r.catch === 'function') r.catch(function() {})
  } catch (e) {}
})(); true`

/** 跳转到指定时间并播放（点字幕行 seek） */
export function seekScript(t: number): string {
  return `(function(){ var v = document.querySelector('video'); if (v) { v.currentTime = ${JSON.stringify(t)}; v.play() } })()`
}
