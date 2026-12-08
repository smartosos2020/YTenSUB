import type { JSX } from 'react'
import { cn } from '@renderer/lib/utils'
/**
 * 模块页统一外壳（浏览页除外）：居中宽度 + 头部（标题/说明/分隔线/右侧控件）。
 * 所有模块页必须套用它——宽度、头部结构只有这一份实现，不会各页跑偏。
 *
 * v2=true：新规范外壳（Tailwind + token，大标题 21px，说明 13px）；
 * 尚未重做的页面不传 v2，仍用旧 styles.css 外壳（第 5 批清理时删除旧分支）。
 */
interface Props {
  /** 标题（可带数量括号） */
  title: React.ReactNode
  /** 标题下的一行说明 */
  desc?: React.ReactNode
  /** 头部右侧控件区 */
  actions?: React.ReactNode
  /** 说明行右侧控件区（与说明文字同一行） */
  descActions?: React.ReactNode
  /** true = 外壳定高且不滚动，由子区域内部滚动（跟读页：播放条固定在底部） */
  fill?: boolean
  /** 新规范外壳 */
  v2?: boolean
  /** v2：标题左侧的控件（如返回按钮） */
  lead?: React.ReactNode
  /** v2：内容区额外类名 */
  bodyClassName?: string
  children: React.ReactNode
}

export default function PageShell({
  title,
  desc,
  actions,
  descActions,
  fill,
  v2,
  lead,
  bodyClassName,
  children
}: Props): JSX.Element {
  if (v2) {
    return (
      <div
        className={cn(
          'ui-v2 page-v2 flex min-h-0 flex-1 flex-col bg-app text-fg',
          fill ? 'overflow-hidden' : 'overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
        )}
      >
        <div
          className={cn(
            'mx-auto flex w-full max-w-[1180px] flex-col px-7 pt-6',
            fill ? 'h-full min-h-0 pb-0' : 'min-h-full pb-8'
          )}
        >
          <header className="mb-5 flex shrink-0 flex-col gap-1.5">
            <div className="flex min-h-9 items-center gap-3">
              {lead}
              <h2 className="min-w-0 flex-1 truncate text-[21px] leading-tight font-semibold tracking-[-0.01em] text-fg">
                {title}
              </h2>
              {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
            </div>
            {(desc || descActions) && (
              <div className="flex min-h-7 items-center gap-3">
                <p className="min-w-0 flex-1 truncate text-[13px] text-fg-2">{desc}</p>
                {descActions && <div className="flex shrink-0 items-center gap-2">{descActions}</div>}
              </div>
            )}
          </header>
          <div className={cn('flex min-h-0 flex-1 flex-col', bodyClassName)}>{children}</div>
        </div>
      </div>
    )
  }
  return (
    <div className={fill ? 'page page-shell page-shell-fill' : 'page page-shell'}>
      <header className="page-head">
        <div className="page-head-row">
          <h2>{title}</h2>
          {actions && <div className="page-head-actions">{actions}</div>}
        </div>
        {(desc || descActions) && (
          <div className={descActions ? 'page-desc page-desc-row' : 'page-desc'}>
            <span>{desc}</span>
            {descActions && <span className="page-desc-actions">{descActions}</span>}
          </div>
        )}
      </header>
      {children}
    </div>
  )
}
