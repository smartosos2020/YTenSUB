import type { JSX, MouseEvent, ReactNode } from 'react'
import { Tabs } from 'radix-ui'

export interface SidePaneTab {
  value: string
  label: string
  content: ReactNode
  /** 页签行右侧的附加按钮（只在该页签选中时显示） */
  extra?: ReactNode
  /** 切走后仍保持挂载（只是隐藏），用于需要保留滚动位置或子组件状态的页签 */
  keepMounted?: boolean
}

/**
 * 观看页 / 本地页的右栏：页签 + 内容 + 底部固定区（切句条）。
 * 始终挂载，宽度过渡到 0 实现收缩；内层宽度固定为面板宽度，收缩动画过程中内容不重排。
 * 左缘拖拽调宽；全屏时经 data-app-chrome 隐藏。
 */
export function SidePane({
  collapsed,
  width,
  onResizeStart,
  tabs,
  tab,
  onTabChange,
  footer,
  id,
  ariaLabel
}: {
  collapsed: boolean
  width: number
  onResizeStart: (e: MouseEvent) => void
  tabs: SidePaneTab[]
  tab: string
  onTabChange: (v: string) => void
  footer?: ReactNode
  id?: string
  ariaLabel?: string
}): JSX.Element {
  const current = tabs.find((t) => t.value === tab)
  return (
    <aside
      id={id}
      aria-label={ariaLabel}
      data-app-chrome
      className="ui-v2 side-pane relative flex min-h-0 shrink-0 flex-col overflow-hidden bg-panel transition-[width] duration-250 ease-out in-[.side-resizing]:transition-none"
      style={{ width: collapsed ? 0 : width }}
    >
      {!collapsed && (
        <div
          title="拖拽调整宽度"
          onMouseDown={onResizeStart}
          className="absolute inset-y-0 left-0 z-20 w-1.5 cursor-col-resize transition-colors duration-150 hover:bg-brand/40 in-[.side-resizing]:bg-brand/40"
        />
      )}
      <Tabs.Root
        value={tab}
        onValueChange={onTabChange}
        className="flex min-h-0 flex-1 flex-col"
        style={{ width }}
      >
        <div className="flex h-11 shrink-0 items-center gap-1 px-2">
          <Tabs.List aria-label={ariaLabel ? `${ariaLabel}页签` : undefined} className="flex items-center gap-1">
            {tabs.map((t) => (
              <Tabs.Trigger
                key={t.value}
                value={t.value}
                // 鼠标按下直接切换且不抢焦点（Radix 的切换因 defaultPrevented 跳过），播控快捷键仍然生效
                onMouseDown={(e) => {
                  if (e.button !== 0 || e.ctrlKey) return
                  e.preventDefault()
                  onTabChange(t.value)
                }}
                className="h-7 rounded-[8px] px-2.5 text-[13px] text-fg-2 outline-none transition-colors duration-150 hover:text-fg focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=active]:bg-hover-2 data-[state=active]:font-medium data-[state=active]:text-fg"
              >
                {t.label}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <span className="flex-1" />
          {current?.extra}
        </div>
        {tabs.map((t) => (
          <Tabs.Content
            key={t.value}
            value={t.value}
            forceMount={t.keepMounted ? true : undefined}
            // Radix 给未选中的面板加 hidden 属性，但 flex 类会盖掉它，需显式隐藏
            className="flex min-h-0 flex-1 flex-col outline-none data-[state=inactive]:hidden"
          >
            {t.content}
          </Tabs.Content>
        ))}
        {footer}
      </Tabs.Root>
    </aside>
  )
}
