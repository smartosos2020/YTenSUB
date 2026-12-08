import type { JSX, ReactNode } from 'react'
import { cn } from '@renderer/lib/utils'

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
