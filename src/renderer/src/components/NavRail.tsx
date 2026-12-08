import type { CSSProperties, JSX, ReactNode, TransitionEvent } from 'react'
import { NavLink } from 'react-router-dom'
import {
  BookOpen,
  Compass,
  Download,
  HardDrive,
  Layers,
  Play,
  RefreshCw,
  Settings,
  Star,
  User
} from 'lucide-react'
import { cn } from '@renderer/lib/utils'
import { formatBadge } from '../../../shared/review'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'

export type UpdateState = 'none' | 'downloading' | 'downloaded' | 'error'

interface Props {
  dueCount: number
  update: { state: UpdateState; pct: number; onClick(): void }
  /** 整栏收起（宽度过渡到 0） */
  collapsed: boolean
  /** 外框宽度过渡结束：App 用来收尾浏览页宽度的过渡处理 */
  onTransitionEnd(event: TransitionEvent<HTMLElement>): void
}

const GROUPS: { to: string; label: string; icon: ReactNode }[][] = [
  [
    { to: '/browse', label: '浏览', icon: <Play /> },
    { to: '/local', label: '本地', icon: <HardDrive /> },
    { to: '/resources', label: '资源', icon: <Download /> }
  ],
  [
    { to: '/curated', label: '精选', icon: <Compass /> },
    { to: '/favorites', label: '收藏', icon: <Star /> }
  ],
  [
    { to: '/vocabulary', label: '生词', icon: <BookOpen /> },
    { to: '/review', label: '复习', icon: <Layers /> }
  ]
]

const FOCUS_RING = 'focus-visible:ring-2 focus-visible:ring-ring/50'

/** 激活态用 aria-current 变体表达：NavLink 会设置它，且 TooltipTrigger asChild 的 Slot 只能合并字符串 className */
const RAIL_ITEM_CLASS = cn(
  'relative flex w-[52px] flex-col items-center gap-[3px] rounded-[10px] pt-[7px] pb-[5px] text-[10.5px] leading-tight font-medium outline-none transition-colors duration-150 [&_svg]:size-[19px] [&_svg]:stroke-[1.8]',
  FOCUS_RING,
  'text-fg-2 hover:bg-hover aria-[current=page]:bg-brand-soft aria-[current=page]:text-brand-text'
)

/** 圆形更新按钮：下载中用 --pct 灌水填充（沿用旧版做法），就绪/失败可点击 */
function UpdateButton({ state, pct, onClick }: Props['update']): JSX.Element {
  const label =
    state === 'downloaded'
      ? '更新已就绪，点击重启安装'
      : state === 'error'
        ? '更新失败，点击重试'
        : `正在下载更新… ${pct}%`
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-disabled={state === 'downloading'}
          onClick={() => {
            if (state !== 'downloading') onClick()
          }}
          style={
            state === 'downloading'
              ? ({
                  '--pct': pct,
                  backgroundImage:
                    'linear-gradient(to right, var(--accent-dim) calc(var(--pct, 0) * 1%), transparent 0)'
                } as CSSProperties)
              : undefined
          }
          className={cn(
            'mb-1 flex size-[30px] items-center justify-center rounded-full border outline-none transition-colors duration-150 [&_svg]:size-[15px]',
            FOCUS_RING,
            state === 'downloaded' && 'border-transparent bg-ok text-white',
            state === 'error' && 'border-transparent bg-danger-soft text-danger',
            state === 'downloading' && 'cursor-default border-line-2 text-fg-2'
          )}
        >
          <RefreshCw />
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * 桌面侧栏：64px，三组入口 + 底部更新 / 设置 / 我的。
 * 外框负责宽度过渡（64px ↔ 0）；收起时内容 invisible，不可聚焦。
 */
export default function NavRail({ dueCount, update, collapsed, onTransitionEnd }: Props): JSX.Element {
  const badge = dueCount > 0 ? formatBadge(dueCount) : ''
  return (
    <div
      data-app-chrome=""
      onTransitionEnd={onTransitionEnd}
      className={cn(
        'ui-v2 relative z-[2] shrink-0 overflow-hidden bg-app transition-[width] duration-[220ms] ease-[cubic-bezier(0.2,0,0,1)]',
        collapsed ? 'w-0' : 'w-16'
      )}
    >
      <nav
        aria-label="主菜单"
        data-collapsed={collapsed ? 'true' : 'false'}
        className={cn(
          'flex h-full w-16 flex-col items-center gap-0.5 pt-1.5 pb-2.5 text-fg select-none',
          collapsed && 'invisible'
        )}
      >
        {GROUPS.map((group, i) => (
          <div key={i} className="flex flex-col items-center gap-0.5">
            {i > 0 && <hr className="my-1.5 h-px w-[26px] border-0 bg-line" />}
            {group.map((item) => (
              <NavLink key={item.to} to={item.to} className={RAIL_ITEM_CLASS}>
                {item.icon}
                <span>{item.label}</span>
                {item.to === '/review' && badge && (
                  <span className="absolute top-[2px] left-[calc(50%+3px)] flex h-4 min-w-4 items-center justify-center rounded-lg bg-danger px-1 text-[10px] font-bold text-white">
                    {badge}
                  </span>
                )}
              </NavLink>
            ))}
          </div>
        ))}
        <div className="flex-1" />
        {update.state !== 'none' && <UpdateButton {...update} />}
        <Tooltip>
          <TooltipTrigger asChild>
            <NavLink
              to="/settings"
              aria-label="设置"
              className={cn(RAIL_ITEM_CLASS, 'pb-[7px]')}
            >
              <Settings />
            </NavLink>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={6}>
            设置
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <NavLink
              to="/profile"
              aria-label="我的"
              className={cn(
                'mt-1 flex size-[30px] items-center justify-center rounded-full bg-[linear-gradient(140deg,#5e5ce6,#0a84ff)] text-white outline-none',
                FOCUS_RING,
                'aria-[current=page]:ring-2 aria-[current=page]:ring-brand/60'
              )}
            >
              <User className="size-[15px]" />
            </NavLink>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={6}>
            我的
          </TooltipContent>
        </Tooltip>
      </nav>
    </div>
  )
}
