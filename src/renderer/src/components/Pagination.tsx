import type { JSX } from 'react'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'
import { cn } from '@renderer/lib/utils'
import { IconButton } from './ui/icon-button'

interface Props {
  /** 当前页（0 基） */
  page: number
  pageCount: number
  onChange: (page: number) => void
}

/** 页码序列：≤5 页全显；否则"当前页窗口 3 个 + … + 末页"（窗口紧邻末页时直接连上，不显示 …） */
export function pageSeq(count: number, c: number): (number | '…')[] {
  if (count <= 5) return Array.from({ length: count }, (_, i) => i)
  const start = Math.min(Math.max(c - 1, 0), count - 3)
  const window3 = [start, start + 1, start + 2]
  const out: (number | '…')[] = [...window3]
  if (window3[2] === count - 2) out.push(count - 1) // 窗口紧邻末页：直接连上
  else if (window3[2] < count - 2) out.push('…', count - 1)
  return out
}

/** 分页控件：« ‹ 1 2 3 … N › »，当前页高亮（pageCount ≤ 1 时不渲染） */
export default function Pagination({ page, pageCount, onChange }: Props): JSX.Element | null {
  if (pageCount <= 1) return null
  const cur = Math.min(page, pageCount - 1)
  return (
    <nav aria-label="分页" className="ui-v2 flex shrink-0 items-center gap-0.5">
      <IconButton label="第一页" disabled={cur === 0} onClick={() => onChange(0)}>
        <ChevronsLeft />
      </IconButton>
      <IconButton label="上一页" disabled={cur === 0} onClick={() => onChange(cur - 1)}>
        <ChevronLeft />
      </IconButton>
      {pageSeq(pageCount, cur).map((p, i) =>
        p === '…' ? (
          <span key={`e${i}`} className="px-1 text-xs text-fg-3">
            …
          </span>
        ) : (
          <button
            key={p}
            type="button"
            aria-current={p === cur ? 'page' : undefined}
            className={cn(
              'h-7 min-w-7 rounded-[8px] px-1.5 text-xs tabular-nums outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50',
              p === cur ? 'bg-brand-soft font-semibold text-brand' : 'text-fg-2 hover:bg-hover hover:text-fg'
            )}
            onClick={() => onChange(p)}
          >
            {p + 1}
          </button>
        )
      )}
      <IconButton label="下一页" disabled={cur >= pageCount - 1} onClick={() => onChange(cur + 1)}>
        <ChevronRight />
      </IconButton>
      <IconButton label="最后一页" disabled={cur >= pageCount - 1} onClick={() => onChange(pageCount - 1)}>
        <ChevronsRight />
      </IconButton>
    </nav>
  )
}
