/** 安卓返回键的分派规则（纯函数，便于在 node 下测试） */
export type AppTab = 'watch' | 'curated' | 'study' | 'fav' | 'my'

export type BackAction = 'webview-back' | 'to-watch' | 'system'

/**
 * 依次判断：观看页且网页能后退 → 网页后退；其他标签 → 回观看页；否则交给系统（退到后台）。
 * 打开着的 RN Modal 会自己消费返回键（onRequestClose），不经过这里。
 */
export function resolveBack(s: { tab: AppTab; webCanGoBack: boolean }): BackAction {
  if (s.tab === 'watch' && s.webCanGoBack) return 'webview-back'
  if (s.tab !== 'watch') return 'to-watch'
  return 'system'
}
