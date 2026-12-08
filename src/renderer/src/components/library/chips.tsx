import type { JSX, ReactNode } from 'react'
import { cn } from '@renderer/lib/utils'
import { CreatorAvatar } from './VideoCard'

/** 筛选胶囊（多选）：选中填强调色 */
export function FilterChip({
  selected,
  onClick,
  children
}: {
  selected: boolean
  onClick: () => void
  children: ReactNode
}): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'h-7 shrink-0 rounded-full px-3 text-xs outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50',
        selected ? 'bg-brand font-medium text-white' : 'bg-hover text-fg-2 hover:bg-hover-2 hover:text-fg'
      )}
    >
      {children}
    </button>
  )
}

/** 创作者胶囊：头像 + 名称（悬停看全名）+ 视频数；name 为 null 时是"全部" */
export function CreatorChip({
  name,
  avatar,
  count,
  selected,
  onClick
}: {
  name: string | null
  avatar?: string | null
  count: number
  selected: boolean
  onClick: () => void
}): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={selected}
      title={name ?? undefined}
      onClick={onClick}
      className={cn(
        'flex h-8 shrink-0 items-center gap-1.5 rounded-full pr-3 text-xs outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50',
        name === null ? 'pl-3' : 'pl-1',
        selected ? 'bg-brand-soft text-brand' : 'bg-hover text-fg-2 hover:bg-hover-2 hover:text-fg'
      )}
    >
      {name !== null && <CreatorAvatar name={name} src={avatar} className="size-6" />}
      <span className="max-w-36 truncate font-medium">{name ?? '全部'}</span>
      <span className={cn('tabular-nums', selected ? 'text-brand/80' : 'text-fg-3')}>{count}</span>
    </button>
  )
}
