import type { JSX } from 'react'
import { BookmarkPlus } from 'lucide-react'
import type { VocabItem } from '../../../../shared/types'
import { formatClock } from '../../../../shared/sentence-nav'
import { EmptyState } from '../ui/empty-state'
import { keepFocus } from '@renderer/lib/utils'
import type { WordSelection } from '../SubtitlePanel'

/** 右栏"本片生词"：这个视频收过的词，点词弹查词卡，点时间跳到出处 */
export function VideoVocabTab({
  items,
  onSeek,
  onOpenWord
}: {
  items: VocabItem[]
  onSeek: (t: number) => void
  onOpenWord: (sel: WordSelection) => void
}): JSX.Element {
  if (items.length === 0) return <EmptyState icon={BookmarkPlus} title="这个视频还没有收过生词" />
  return (
    <ul className="ui-v2 min-h-0 flex-1 overflow-y-auto px-2 py-1" aria-label="本片生词">
      {items.map((item) => {
        const clock = formatClock(item.timestamp)
        return (
          <li key={item.id} className="flex items-start gap-2 rounded-[10px] px-3 py-2 transition-colors duration-150 hover:bg-hover">
            <div className="min-w-0 flex-1">
              <button
                type="button"
                onMouseDown={keepFocus}
                className="max-w-full truncate rounded-xs text-left text-sm font-medium text-fg outline-none hover:text-brand-text focus-visible:ring-2 focus-visible:ring-ring/50"
                onClick={(e) =>
                  onOpenWord({ text: item.text, rect: e.currentTarget.getBoundingClientRect(), sentence: item.sentence })
                }
              >
                {item.text}
              </button>
              {item.translation && (
                <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-fg-2">{item.translation}</p>
              )}
            </div>
            <button
              type="button"
              aria-label={`跳到 ${clock}`}
              onMouseDown={keepFocus}
              title="跳到出处"
              className="mt-0.5 shrink-0 rounded-xs bg-hover px-1.5 py-0.5 text-[11px] tabular-nums text-fg-2 outline-none transition-colors duration-150 hover:bg-hover-2 hover:text-fg focus-visible:ring-2 focus-visible:ring-ring/50"
              onClick={() => onSeek(item.timestamp)}
            >
              {clock}
            </button>
          </li>
        )
      })}
    </ul>
  )
}
