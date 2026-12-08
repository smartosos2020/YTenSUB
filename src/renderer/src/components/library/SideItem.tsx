import type { JSX, ReactNode } from 'react'
import { cn } from '@renderer/lib/utils'

/** 片库左栏一行（收藏页分类 / 创作者、精选页创作者共用）：选中 accent-soft 底 + 强调色文字，右侧计数 */
export function SideItem({
  selected,
  onClick,
  title,
  count,
  children,
  trailing
}: {
  selected: boolean
  onClick: () => void
  title?: string
  count: number
  children: ReactNode
  trailing?: ReactNode
}): JSX.Element {
  return (
    <div className="group/item relative">
      <button
        type="button"
        title={title}
        aria-pressed={selected}
        onClick={onClick}
        className={cn(
          'flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left text-[13px] outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50',
          selected ? 'bg-brand-soft font-medium text-brand' : 'text-fg-2 hover:bg-hover hover:text-fg',
          trailing && 'pr-9'
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2 truncate">{children}</span>
        <span className={cn('shrink-0 text-xs tabular-nums', selected ? 'text-brand/80' : 'text-fg-3', trailing && 'group-hover/item:invisible')}>
          {count}
        </span>
      </button>
      {trailing && (
        <div className="absolute top-1/2 right-1 hidden -translate-y-1/2 group-hover/item:block focus-within:block">
          {trailing}
        </div>
      )}
    </div>
  )
}
