import { useEffect, useLayoutEffect, useRef } from 'react'
import { HOST_SKIP_SELECTOR, watchKey, type WatchAction } from '../../../shared/watch-shortcuts'

/**
 * 宿主文档上的播控快捷键（Space、←/→、↑/↓、R、S）。active 与 handlers 经 ref 读最新值，监听只挂一次。
 * 焦点在输入框、可编辑区域、按钮或菜单里，或按键已被别处处理时不劫持；焦点在 <video> 上时 Space、←、→ 交给原生控件。
 */
export function useWatchShortcuts(opts: { active: boolean; handlers: Record<WatchAction, () => void> }): void {
  const activeRef = useRef(opts.active)
  const handlersRef = useRef(opts.handlers)
  useLayoutEffect(() => {
    activeRef.current = opts.active
    handlersRef.current = opts.handlers
  })
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      // 已被别的组件处理（如 Radix 菜单的方向键 / 空格），或在菜单里打字（Radix typeahead 的 r / s）
      if (!activeRef.current || e.defaultPrevented) return
      const target = e.target instanceof Element ? e.target : null
      if (target?.closest('[role="menu"]')) return
      const action = watchKey({
        key: e.key,
        altKey: e.altKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        editable: !!target?.closest(HOST_SKIP_SELECTOR),
        mediaFocused: target?.tagName === 'VIDEO'
      })
      if (!action) return
      e.preventDefault()
      handlersRef.current[action]()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])
}
