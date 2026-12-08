/** 注入播放器页面执行的脚本（纯字符串生成，桌面端与手机端共用）。 */

/** 设置 YouTube 播放倍速：优先走 movie_player API，退回 video 元素。非有限数或 <= 0 按 1，> 16 按 16。 */
export function rateScript(rate: number): string {
  const r = Number.isFinite(rate) && rate > 0 ? Math.min(rate, 16) : 1
  return `(function(){var r=${r};var p=document.getElementById('movie_player');if(p&&p.setPlaybackRate){p.setPlaybackRate(r)}else{var v=document.querySelector('video');if(v)v.playbackRate=r}return true})()`
}
