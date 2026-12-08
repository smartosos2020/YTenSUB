import type { JSX } from 'react'
import { Lock, MoreHorizontal, Star, type LucideIcon } from 'lucide-react'
import { cn } from '@renderer/lib/utils'
import { LEVEL_COLORS } from '../../../../shared/design-tokens'
import { fmtDuration, hueOf } from '../../lib/format'
import { Tip } from '../ui/tip'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../ui/dropdown-menu'

/** 创作者头像：有图用图，没有显示首字母 + 按名字哈希的稳定色相 */
export function CreatorAvatar({
  name,
  src,
  className
}: {
  name: string
  src?: string | null
  className?: string
}): JSX.Element {
  return src ? (
    <img src={src} alt="" className={cn('size-5 shrink-0 rounded-full object-cover', className)} />
  ) : (
    <span
      aria-hidden
      className={cn(
        'grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-semibold text-white',
        className
      )}
      style={{ background: `hsl(${hueOf(name)} 45% 40%)` }}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  )
}

export interface CardMenuItem {
  label: string
  icon?: LucideIcon
  danger?: boolean
  disabled?: boolean
  onSelect: () => void
}

interface Props {
  layout?: 'grid' | 'list'
  thumbnail: string
  title: string
  channel: string
  avatar?: string | null
  level?: string | null
  /** 难度色块的 Tooltip（收藏页：自动估值 / 手动定级） */
  levelTip?: string
  duration?: number
  /** 头像行末尾的日期（精选 = 发布时间，收藏 = 收藏时间）；没有就不显示 */
  meta?: string | null
  tags?: string[]
  /** 标为已看：缩略图左下"已看" */
  watched?: boolean
  /** 免费额度外：毛玻璃锁层，点击开会员说明 */
  locked?: boolean
  onUnlock?: () => void
  /** 卡片忙碌提示（如"正在生成跟读脚本…"），显示在缩略图上 */
  busy?: string | null
  onOpen: () => void
  /** 星标：on = 已收藏（常亮）；onAdd 有值且未收藏时悬停显示"加入收藏" */
  star?: { on: boolean; onAdd?: () => void }
  menuLabel?: string
  menu?: CardMenuItem[]
}

// 不用 backdrop-filter：Electron 窗口最大化时，成批的 backdrop-filter 会让 Chromium 滚动后漏画
// （拖滚动条时卡片整片空白闪烁、创作者横条滚动后不显示）。按钮用更实的底色，锁定卡直接模糊内容本身
const CHIP =
  'grid size-7 place-items-center rounded-full bg-black/65 text-white transition-opacity duration-150 outline-none hover:bg-black/80 focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-4'

/** 片库视频卡片（精选 / 收藏共用）：缩略图 + 两行标题 + 头像名称日期；悬停出星标和"⋯" */
export function VideoCard({
  layout = 'grid',
  thumbnail,
  title,
  channel,
  avatar,
  level,
  levelTip,
  duration,
  meta,
  tags,
  watched,
  locked,
  onUnlock,
  busy,
  onOpen,
  star,
  menuLabel = '更多操作',
  menu
}: Props): JSX.Element {
  const list = layout === 'list'
  const dur = fmtDuration(duration)
  const levelColor = level ? LEVEL_COLORS[level as keyof typeof LEVEL_COLORS] : undefined
  const levelBadge = level ? (
    <span
      className="absolute top-1.5 left-1.5 rounded-xs px-1.5 py-px text-[11px] font-semibold text-white"
      style={{ background: levelColor ?? 'rgba(0,0,0,0.6)' }}
    >
      {level}
    </span>
  ) : null

  return (
    <div
      className={cn(
        'ui-v2 group relative overflow-hidden rounded-md border border-line bg-panel transition-colors duration-150 hover:border-line-2',
        list ? 'flex items-center gap-3 p-2' : 'flex flex-col'
      )}
    >
      <div
        className={cn(
          'relative shrink-0 overflow-hidden bg-hover',
          list ? 'aspect-video w-40 rounded-sm' : 'aspect-video w-full',
          locked && 'blur-md'
        )}
      >
        <button
          type="button"
          className="block size-full cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          onClick={onOpen}
          aria-label={`打开 ${title}`}
          tabIndex={locked ? -1 : 0}
        >
          {thumbnail ? (
            <img src={thumbnail} alt="" loading="lazy" className="size-full object-cover" />
          ) : null}
        </button>
        {levelBadge && (levelTip ? <Tip label={levelTip}>{levelBadge}</Tip> : levelBadge)}
        {dur && (
          <span className="pointer-events-none absolute right-1.5 bottom-1.5 rounded-xs bg-black/70 px-1.5 py-px text-[11px] text-white tabular-nums">
            {dur}
          </span>
        )}
        {watched && (
          <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-xs bg-black/70 px-1.5 py-px text-[11px] text-white">
            已看
          </span>
        )}
        {busy && (
          <div className="absolute inset-0 grid place-items-center bg-black/55 px-3 text-center text-xs text-white">
            {busy}
          </div>
        )}
      </div>

      <div
        className={cn(
          'flex min-w-0 flex-col gap-1.5',
          list ? 'flex-1 py-0.5 pr-16' : 'p-2.5 pb-3',
          locked && 'blur-md'
        )}
      >
        <button
          type="button"
          onClick={onOpen}
          tabIndex={locked ? -1 : 0}
          className="line-clamp-2 cursor-pointer text-left text-[13px] leading-snug font-medium text-fg outline-none hover:text-brand focus-visible:text-brand"
          title={title}
        >
          {title}
        </button>
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-fg-2">
          {channel && <CreatorAvatar name={channel} src={avatar} />}
          <span className="min-w-0 truncate">{channel}</span>
          {meta && <span className="shrink-0 text-fg-3">· {meta}</span>}
        </div>
        {tags && tags.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {tags.map((t) => (
              <span key={t} className="rounded-xs bg-hover px-1.5 py-px text-[11px] text-fg-2">
                {t}
              </span>
            ))}
          </div>
        )}
      </div>

      {locked && (
        <button
          type="button"
          onClick={onUnlock}
          className="absolute inset-0 z-10 flex cursor-pointer flex-col items-center justify-center gap-2 bg-app/45 text-fg outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <Lock className="size-5" />
          <span className="rounded-full bg-brand px-3 py-1 text-xs font-medium text-white">开通会员解锁</span>
        </button>
      )}

      {/* 悬停操作：星标 + "⋯"（锁定卡上"⋯"仍可用） */}
      <div
        className={cn(
          'absolute z-20 flex items-center gap-1',
          list ? 'top-1/2 right-2 -translate-y-1/2' : 'top-1.5 right-1.5'
        )}
      >
        {star?.on ? (
          <Tip label="已收藏">
            <span className={cn(CHIP, 'text-[#ffd60a]')} aria-label="已收藏" role="img">
              <Star className="fill-current" />
            </span>
          </Tip>
        ) : star?.onAdd && !locked ? (
          <Tip label="加入收藏">
            <button
              type="button"
              aria-label="加入收藏"
              onClick={star.onAdd}
              className={cn(CHIP, 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100')}
            >
              <Star />
            </button>
          </Tip>
        ) : null}
        {menu && menu.length > 0 && (
          <DropdownMenu modal={false}>
            <Tip label={menuLabel}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={menuLabel}
                  className={cn(
                    CHIP,
                    'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100'
                  )}
                >
                  <MoreHorizontal />
                </button>
              </DropdownMenuTrigger>
            </Tip>
            <DropdownMenuContent align="end" className="ui-v2 min-w-40">
              {menu.map((m) => (
                <DropdownMenuItem
                  key={m.label}
                  disabled={m.disabled}
                  variant={m.danger ? 'destructive' : 'default'}
                  onSelect={m.onSelect}
                >
                  {m.icon && <m.icon />}
                  {m.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  )
}

/** 卡片网格：自适应列数，最小卡宽 220px */
export const VIDEO_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3'
