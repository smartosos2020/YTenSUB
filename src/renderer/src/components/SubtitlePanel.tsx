import { memo, useCallback, useEffect, useRef, type JSX, type ReactNode } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Captions, CaptionsOff, Download, Ellipsis, Loader2 } from 'lucide-react'
import { Cue, findActiveCueIndex } from '../../../shared/captions'
import { cn, keepFocus } from '@renderer/lib/utils'
import { formatOffset } from '../lib/format'
import WordSpans from './WordSpans'
import { ICON_BUTTON, IconButton } from './ui/icon-button'
import { Tip } from './ui/tip'
import { Segmented } from './ui/segmented'
import { EmptyState } from './ui/empty-state'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from './ui/dropdown-menu'

export interface WordSelection {
  text: string
  rect: DOMRect
  sentence: string
}

interface Props {
  cues: Cue[]
  windowed?: boolean
  /** 播放时间（秒）；与 activeIdx 二选一 */
  time?: number
  /** 当前句序号（父组件已算好时直接传入，播放时钟不必触发本组件重渲染） */
  activeIdx?: number
  hasCaptions: boolean
  onSeek: (t: number) => void
  onWordSelect: (sel: WordSelection) => void
  /** 悬停取词（悬停 300ms 弹出翻译，设置页开关控制） */
  onWordHover?: (word: string, rect: DOMRect, sentence: string) => void
  /** 是否显示中文字幕（开关状态，默认关） */
  showZh: boolean
  /** 与 cues 等长对齐的中文字幕；null 表示尚未就绪 */
  zhLines: (string | null)[] | null
  /** 正在批量翻译中（无自带中文字幕时的回退翻译） */
  zhLoading: boolean
  onShowZhChange: (v: boolean) => void
  /** 已加入生词本的单词（小写），字幕中橙色高亮 */
  knownWords: ReadonlySet<string>
  savedTranslations: ReadonlyMap<string, string>
  /** 中文轨时间微调（仅存在原生中文轨时展示） */
  hasZhNative: boolean
  zhOffset: number
  onZhOffset: (delta: number) => void
  /** 导出双语字幕 */
  onExport: () => void
  /** 字幕正在提取：列表为空时显示骨架，代替空状态文案 */
  loading?: boolean
  /** 追加到工具行"⋯"菜单末尾的菜单内容（本地页：英文偏移、兼容音量） */
  extraMenu?: ReactNode
}

interface RowProps {
  cue: Cue
  idx: number
  active: boolean
  /** 已播过的句子（在当前句之前） */
  played: boolean
  showZh: boolean
  zh: string | null
  knownWords: ReadonlySet<string>
  savedTranslations: ReadonlyMap<string, string>
  onSeek: (t: number) => void
  onWord: (text: string, rect: DOMRect, sentence: string) => void
  onWordHover?: (text: string, rect: DOMRect, sentence: string) => void
}

/** 单行字幕：memo 化，播放进度刷新时只有高亮变化的行重渲染 */
const CueRow = memo(function CueRow({
  cue,
  idx,
  active,
  played,
  showZh,
  zh,
  knownWords,
  savedTranslations,
  onSeek,
  onWord,
  onWordHover
}: RowProps): JSX.Element {
  const handleClick = (): void => {
    const sel = window.getSelection()
    if (sel && !sel.isCollapsed) return // 拖选时不触发跳转
    onSeek(cue.start)
  }

  return (
    <div
      data-cue-idx={idx}
      data-played={played ? 'true' : undefined}
      aria-current={active ? 'true' : undefined}
      className={cn(
        'cue relative cursor-pointer rounded-[10px] px-3 py-1.5 leading-relaxed transition-colors duration-150',
        active
          ? 'active bg-brand-soft text-fg before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-brand'
          : cn('hover:bg-hover', played ? 'text-fg-3' : 'text-fg-2')
      )}
      onClick={handleClick}
    >
      <div className={cn('cue-en', active ? 'text-[15px] font-medium' : 'text-sm')}>
        <WordSpans
          text={cue.text}
          knownWords={knownWords}
          savedTranslations={savedTranslations}
          onWord={onWord}
          onWordHover={onWordHover}
        />
      </div>
      {showZh && zh && <div className="cue-zh mt-0.5 text-[13px] leading-normal opacity-85">{zh}</div>}
    </div>
  )
})

const ZH_OPTIONS = [
  { value: 'en' as const, label: '英' },
  { value: 'bi' as const, label: '双' }
]

/** 列表顶部工具行：英 / 双 · 翻译中… · 导出 · ⋯（中文轨时间微调 + 页面附加项）；单句循环在切句条 */
function SubsToolbar({
  showZh,
  disabled,
  loading,
  onChange,
  hasZhNative,
  zhOffset,
  onZhOffset,
  onExport,
  extraMenu
}: {
  showZh: boolean
  disabled: boolean
  loading: boolean
  onChange: (v: boolean) => void
  hasZhNative: boolean
  zhOffset: number
  onZhOffset: (delta: number) => void
  onExport: () => void
  extraMenu?: ReactNode
}): JSX.Element {
  const showZhOffset = showZh && hasZhNative
  const hasMenu = showZhOffset || !!extraMenu
  // 菜单项点击后不关菜单，便于连续微调
  const nudge = (delta: number) => (e: Event) => {
    e.preventDefault()
    onZhOffset(delta)
  }
  return (
    <div className="subs-toolbar ui-v2 flex h-10 shrink-0 items-center gap-2 border-b border-line px-3 text-fg-2">
      {/* 禁用的分段收不到悬停，Tooltip 挂在外层 span 上 */}
      <Tip label={disabled ? '打开一个带字幕的视频后可用' : '只看英文 / 中英双语'}>
        <span className="inline-flex">
          <Segmented
            ariaLabel="字幕语言"
            value={showZh ? 'bi' : 'en'}
            onChange={(v) => onChange(v === 'bi')}
            disabled={disabled}
            options={ZH_OPTIONS}
          />
        </span>
      </Tip>
      {loading && (
        <span className="inline-flex items-center gap-1 text-xs text-fg-3">
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          翻译中…
        </span>
      )}
      <span className="flex-1" />
      <IconButton label="导出双语字幕（SRT）" disabled={disabled} onMouseDown={keepFocus} onClick={onExport}>
        <Download />
      </IconButton>
      {hasMenu && (
        <DropdownMenu>
          <Tip label="更多">
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="更多"
                onMouseDown={keepFocus}
                className={cn(ICON_BUTTON, 'data-[state=open]:bg-hover-2')}
              >
                <Ellipsis />
              </button>
            </DropdownMenuTrigger>
          </Tip>
          <DropdownMenuContent align="end" className="min-w-48" onCloseAutoFocus={(e) => e.preventDefault()}>
            {showZhOffset && (
              <>
                <DropdownMenuLabel>中文字幕时间微调</DropdownMenuLabel>
                <div className="flex items-center gap-1 px-1 pb-1">
                  <DropdownMenuItem className="flex-1 justify-center" onSelect={nudge(-0.5)}>
                    −0.5s
                  </DropdownMenuItem>
                  <span className="min-w-16 text-center text-xs tabular-nums text-fg-2">
                    当前 {formatOffset(zhOffset)}
                  </span>
                  <DropdownMenuItem className="flex-1 justify-center" onSelect={nudge(0.5)}>
                    +0.5s
                  </DropdownMenuItem>
                </div>
              </>
            )}
            {showZhOffset && extraMenu && <DropdownMenuSeparator />}
            {extraMenu}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}

/** 字幕提取中：占位骨架 */
function SubsSkeleton(): JSX.Element {
  return (
    <div className="ui-v2 flex flex-1 flex-col gap-3 px-4 py-4" aria-busy="true" aria-label="字幕加载中">
      {[92, 70, 84, 60, 88, 74].map((w, i) => (
        <div key={i} className="h-4 animate-pulse rounded-[6px] bg-hover" style={{ width: `${w}%` }} />
      ))}
    </div>
  )
}

function SubtitlePanel({
  cues,
  windowed = false,
  time = 0,
  activeIdx: activeIdxProp,
  hasCaptions,
  onSeek,
  onWordSelect,
  onWordHover,
  showZh,
  zhLines,
  zhLoading,
  onShowZhChange,
  knownWords,
  savedTranslations,
  hasZhNative,
  zhOffset,
  onZhOffset,
  onExport,
  loading = false,
  extraMenu
}: Props): JSX.Element {
  const rawIdx = activeIdxProp ?? findActiveCueIndex(cues, time)
  const activeIdx = rawIdx < cues.length ? rawIdx : -1
  const activeRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    enabled: windowed,
    count: cues.length,
    getScrollElement: () => panelRef.current,
    estimateSize: () => (showZh ? 68 : 46),
    overscan: 8
  })

  useEffect(() => {
    if (activeIdx < 0) return
    if (windowed) virtualizer.scrollToIndex(activeIdx, { align: 'center' })
    else activeRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [activeIdx, virtualizer, windowed])

  // 单词点击回调必须引用稳定（useCallback），否则每次渲染都是新函数，
  // CueRow 的 memo 会失效，导致播放进度刷新（每 300ms）时全列表重渲染
  const handleWord = useCallback(
    (text: string, rect: DOMRect, sentence: string) => onWordSelect({ text, rect, sentence }),
    [onWordSelect]
  )

  // 拖选短语（可跨单词）：mouseup 时取选区文本
  const handleMouseUp = (): void => {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed) return
    const text = sel.toString().trim()
    if (!text) return
    const rect = sel.getRangeAt(0).getBoundingClientRect()
    let el: Node | null = sel.anchorNode
    while (el && !(el instanceof HTMLElement && el.dataset.cueIdx !== undefined)) {
      el = el.parentNode
    }
    // 所在句只取英文行，避免中文字幕混入划词翻译的语境
    const sentence =
      el instanceof HTMLElement
        ? (el.querySelector('.cue-en')?.textContent ?? el.textContent ?? '').trim()
        : ''
    onWordSelect({ text, rect, sentence })
  }

  const renderRow = (cue: Cue, index: number): JSX.Element => (
    <CueRow
      cue={cue}
      idx={index}
      active={index === activeIdx}
      played={activeIdx >= 0 && index < activeIdx}
      showZh={showZh}
      zh={showZh ? (zhLines?.[index] ?? null) : null}
      knownWords={knownWords}
      savedTranslations={savedTranslations}
      onSeek={onSeek}
      onWord={handleWord}
      onWordHover={onWordHover}
    />
  )

  return (
    <div className="subs-wrap ui-v2 flex min-h-0 flex-1 flex-col">
      <SubsToolbar
        showZh={showZh}
        disabled={cues.length === 0}
        loading={zhLoading}
        onChange={onShowZhChange}
        hasZhNative={hasZhNative}
        zhOffset={zhOffset}
        onZhOffset={onZhOffset}
        onExport={onExport}
        extraMenu={extraMenu}
      />
      {cues.length === 0 ? (
        loading ? (
          <SubsSkeleton />
        ) : hasCaptions ? (
          <EmptyState icon={Captions} title="打开一个视频，字幕会显示在这里" />
        ) : (
          <EmptyState icon={CaptionsOff} title="该视频没有英文字幕" />
        )
      ) : (
        <div
          ref={panelRef}
          className="subtitle-panel min-h-0 flex-1 overflow-y-auto px-2 py-2"
          onMouseUp={handleMouseUp}
        >
          {windowed ? (
            <div style={{ position: 'relative', height: virtualizer.getTotalSize() }}>
              {virtualizer.getVirtualItems().map(({ key, index, start }) => (
                <div
                  key={key}
                  ref={virtualizer.measureElement}
                  data-index={index}
                  style={{ position: 'absolute', top: 0, width: '100%', transform: `translateY(${start}px)` }}
                >
                  {renderRow(cues[index], index)}
                </div>
              ))}
            </div>
          ) : (
            cues.map((cue, index) => (
              <div key={index} ref={index === activeIdx ? activeRef : undefined}>
                {renderRow(cue, index)}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  )
}

/** memo：浏览页传 activeIdx 时，只有换句/字幕/生词变化才重渲染整个列表 */
export default memo(SubtitlePanel)
