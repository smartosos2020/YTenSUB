import type { JSX, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

/** 空状态：图标 + 一句说明，可选一个操作 */
export function EmptyState({
  icon: Icon,
  title,
  action
}: {
  icon: LucideIcon
  title: string
  action?: ReactNode
}): JSX.Element {
  return (
    <div className="ui-v2 flex flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
      <Icon className="size-8 text-fg-3" strokeWidth={1.5} aria-hidden />
      <p className="max-w-60 text-[13px] leading-relaxed text-fg-2">{title}</p>
      {action}
    </div>
  )
}
