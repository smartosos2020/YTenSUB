import { useEffect, useRef, useState, type JSX, type KeyboardEvent, type ReactElement } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowRight,
  Captions,
  ChevronLeft,
  ChevronRight,
  Copy,
  Minus,
  PanelLeft,
  PanelRight,
  RotateCw,
  Search,
  Square,
  Star,
  X
} from 'lucide-react'
import { api } from '../api'
import type { Folder } from '../../../shared/types'
// 图标复制自 resources/icon.png（vite 构建无法引用 renderer 根目录外的文件）
import iconUrl from '../assets/icon.png'
import { cn } from '@renderer/lib/utils'
import { browseActions, useBrowseBar } from '@renderer/lib/browse-bridge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@renderer/components/ui/dropdown-menu'

interface Props {
  /** 字幕浮层总开关 */
  showCaptions: boolean
  onToggleCaptions(): void
  /** 左侧菜单是否收起 */
  navCollapsed: boolean
  onToggleNav(): void
}

/** 标题栏图标按钮：悬停只叠底色，不改图标颜色 */
const ICON_BUTTON =
  'inline-flex size-7 shrink-0 items-center justify-center rounded-[8px] text-fg-2 outline-none transition-colors duration-150 [-webkit-app-region:no-drag] hover:bg-hover active:bg-hover-2 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4 [&_svg]:shrink-0'
/** 开关开启态：只加底色，图标颜色不变 */
const ICON_BUTTON_ON = 'bg-hover-2 hover:bg-hover-2'
/** 窗口按钮：贴右上角撑满标题栏高度 */
const WINDOW_BUTTON =
  'inline-flex h-full w-[46px] items-center justify-center text-fg-2 outline-none transition-colors duration-150 hover:bg-hover active:bg-hover-2 focus-visible:bg-hover [&_svg]:size-3.5'

const ADDRESS_PLACEHOLDER = '搜索 YouTube 或粘贴视频链接'

/** 给按钮加 Tooltip（标题栏在窗口顶端，提示朝下） */
function Tip({ label, children }: { label: string; children: ReactElement }): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * 自定义标题栏（主进程 frame: false），42px，整条可拖动、可交互元素 no-drag。
 * 从左到右：logo、左侧菜单收起、后退 / 前进 / 刷新、地址栏、星标 / 字幕浮层 / 右栏、窗口按钮。
 * 浏览页的状态与操作经 browse-bridge 取得；地址栏在任何页面可用，回车后切到浏览页打开。
 */
export default function TitleBar({
  showCaptions,
  onToggleCaptions,
  navCollapsed,
  onToggleNav
}: Props): JSX.Element {
  const location = useLocation()
  const navigate = useNavigate()
  const onBrowse = location.pathname === '/' || location.pathname === '/browse'
  const bar = useBrowseBar()
  const [maximized, setMaximized] = useState(false)
  const [favMenuOpen, setFavMenuOpen] = useState(false)
  const [folders, setFolders] = useState<Folder[]>([])

  useEffect(() => api.onWindowMaximizeChanged(setMaximized), [])

  // 地址栏：编辑中显示草稿（null = 未编辑）；未编辑时浏览页显示视频标题或网址，其他页面留空
  const inputRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const showTitle = onBrowse && bar.hasVideo && bar.title !== ''
  const address = draft ?? (onBrowse ? (showTitle ? bar.title : bar.url) : '')

  const onAddressFocus = (): void => {
    setDraft(onBrowse ? bar.url : '')
    // 等网址替换掉标题、鼠标点击放好光标之后再全选
    window.setTimeout(() => {
      const el = inputRef.current
      if (el && document.activeElement === el) el.select()
    }, 0)
  }

  /** 回车 / 点「打开」共用：非浏览页先切过去；空输入只切页，不重新打开首页 */
  const submitAddress = (value: string): void => {
    if (!onBrowse) navigate('/browse')
    if (value.trim() !== '') browseActions()?.open(value)
    setDraft(null)
    inputRef.current?.blur()
  }

  const onAddressKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter') {
      e.preventDefault()
      submitAddress(e.currentTarget.value)
    } else if (e.key === 'Escape') {
      setDraft(null)
      e.currentTarget.blur()
    }
  }

  const onFavMenuOpenChange = (open: boolean): void => {
    setFavMenuOpen(open)
    if (open) {
      void api
        .folderList()
        .then((list: Folder[]) => setFolders(list))
        .catch(() => {})
    }
  }

  const navLabel = navCollapsed ? '展开菜单' : '收起菜单'
  const showStar = onBrowse && bar.hasVideo

  // 星标隐藏或已收藏时收起分类菜单，免得下次出现星标时菜单自己弹开
  useEffect(() => {
    if (!showStar || bar.isFav) setFavMenuOpen(false)
  }, [showStar, bar.isFav])

  return (
    <header
      role="banner"
      data-app-chrome=""
      className="ui-v2 flex h-[42px] shrink-0 items-center gap-1 bg-app pl-[10px] text-fg select-none [-webkit-app-region:drag]"
    >
      <img src={iconUrl} alt="" draggable={false} className="size-5 shrink-0" />
      <Tip label={navLabel}>
        <button
          type="button"
          className={ICON_BUTTON}
          aria-label={navLabel}
          aria-expanded={!navCollapsed}
          onClick={onToggleNav}
        >
          <PanelLeft />
        </button>
      </Tip>

      <div className="ml-1 flex items-center gap-1">
        <Tip label="后退">
          <button
            type="button"
            className={ICON_BUTTON}
            aria-label="后退"
            disabled={!onBrowse}
            onClick={() => browseActions()?.back()}
          >
            <ChevronLeft />
          </button>
        </Tip>
        <Tip label="前进">
          <button
            type="button"
            className={ICON_BUTTON}
            aria-label="前进"
            disabled={!onBrowse}
            onClick={() => browseActions()?.forward()}
          >
            <ChevronRight />
          </button>
        </Tip>
        <Tip label="刷新">
          <button
            type="button"
            className={ICON_BUTTON}
            aria-label="刷新"
            disabled={!onBrowse}
            onClick={() => browseActions()?.reload()}
          >
            <RotateCw />
          </button>
        </Tip>
      </div>

      <div className="flex min-w-0 flex-1 justify-center px-2">
        <label className="flex h-7 w-full max-w-[600px] min-w-0 items-center gap-2 rounded-sm border border-line bg-hover px-2.5 transition-colors duration-150 [-webkit-app-region:no-drag] focus-within:border-brand/60">
          <Search className="size-3.5 shrink-0 text-fg-3" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            spellCheck={false}
            aria-label="地址栏"
            placeholder={ADDRESS_PLACEHOLDER}
            value={address}
            onFocus={onAddressFocus}
            onBlur={() => setDraft(null)}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onAddressKeyDown}
            className={cn(
              'h-full min-w-0 flex-1 truncate bg-transparent text-[12.5px] outline-none select-text placeholder:text-fg-3',
              showTitle && draft === null ? 'font-semibold text-fg' : 'text-fg-2'
            )}
          />
          <Tip label="打开">
            <button
              type="button"
              aria-label="打开"
              // 阻止 mousedown 抢走输入框焦点，免得 blur 先清掉草稿
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => submitAddress(address)}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded-[6px] text-fg-3 outline-none transition-colors duration-150 [-webkit-app-region:no-drag] hover:bg-hover-2 hover:text-fg focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-3.5"
            >
              <ArrowRight />
            </button>
          </Tip>
        </label>
      </div>

      <div className="ml-3 flex items-center gap-0.5">
        {showStar &&
          (bar.isFav ? (
            <Tip label="收藏">
              <button
                type="button"
                className={ICON_BUTTON}
                aria-label="收藏"
                aria-pressed
                onClick={() => void browseActions()?.removeFav()}
              >
                <Star className="fill-[#ffd60a] text-[#ffd60a]" />
              </button>
            </Tip>
          ) : (
            <DropdownMenu open={favMenuOpen} onOpenChange={onFavMenuOpenChange}>
              <Tip label="收藏">
                <DropdownMenuTrigger asChild>
                  <button type="button" className={ICON_BUTTON} aria-label="收藏">
                    <Star />
                  </button>
                </DropdownMenuTrigger>
              </Tip>
              {/* 关闭后不把焦点还给星标：否则星标的 Tooltip 会被焦点再次弹出 */}
              <DropdownMenuContent
                align="end"
                className="min-w-40"
                onCloseAutoFocus={(e) => e.preventDefault()}
              >
                <DropdownMenuLabel className="text-xs text-fg-3">收藏到</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => void browseActions()?.addToFolder(null)}>
                  未分类
                </DropdownMenuItem>
                {folders.map((f) => (
                  <DropdownMenuItem key={f.id} onSelect={() => void browseActions()?.addToFolder(f.id)}>
                    {f.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ))}
        <Tip label="字幕浮层">
          <button
            type="button"
            className={cn(ICON_BUTTON, showCaptions && ICON_BUTTON_ON)}
            aria-label="字幕浮层"
            aria-pressed={showCaptions}
            onClick={onToggleCaptions}
          >
            <Captions />
          </button>
        </Tip>
        {onBrowse && (
          <Tip label="右栏">
            <button
              type="button"
              className={cn(ICON_BUTTON, !bar.sideCollapsed && ICON_BUTTON_ON)}
              aria-label="右栏"
              aria-pressed={!bar.sideCollapsed}
              onClick={() => browseActions()?.toggleSide()}
            >
              <PanelRight />
            </button>
          </Tip>
        )}
      </div>

      <div className="ml-2.5 flex self-stretch [-webkit-app-region:no-drag]">
        <Tip label="最小化">
          <button type="button" className={WINDOW_BUTTON} aria-label="最小化" onClick={() => api.windowMinimize()}>
            <Minus strokeWidth={1.6} />
          </button>
        </Tip>
        <Tip label={maximized ? '还原' : '最大化'}>
          <button
            type="button"
            className={WINDOW_BUTTON}
            aria-label={maximized ? '还原' : '最大化'}
            onClick={() => api.windowToggleMaximize()}
          >
            {maximized ? <Copy strokeWidth={1.6} /> : <Square strokeWidth={1.6} />}
          </button>
        </Tip>
        <Tip label="关闭">
          <button
            type="button"
            className={cn(WINDOW_BUTTON, 'hover:bg-[#e81123] hover:text-white active:bg-[#e81123]/80')}
            aria-label="关闭"
            onClick={() => api.windowClose()}
          >
            <X strokeWidth={1.6} />
          </button>
        </Tip>
      </div>
    </header>
  )
}
