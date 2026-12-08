import { memo, useCallback, useEffect, useRef, type JSX } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Cue, findActiveCueIndex } from '../../../shared/captions'
import WordSpans from './WordSpans'
import RepeatIcon from './icons/RepeatIcon'
import DownloadIcon from './icons/DownloadIcon'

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
  /** 单句循环 */
  looping: boolean
  onLoopChange: (v: boolean) => void
  /** 中文轨时间微调（仅存在原生中文轨时展示） */
  hasZhNative: boolean
  zhOffset: number
  onZhOffset: (delta: number) => void
  /** 导出双语字幕 */
  onExport: () => void
}

interface RowProps {
  cue: Cue
  idx: number
  active: boolean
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
    <div data-cue-idx={idx} className={'cue' + (active ? ' active' : '')} onClick={handleClick}>
      <div className="cue-en">
        <WordSpans
          text={cue.text}
          knownWords={knownWords}
          savedTranslations={savedTranslations}
          onWord={onWord}
          onWordHover={onWordHover}
        />
      </div>
      {showZh && zh && <div className="cue-zh">{zh}</div>}
    </div>
  )
})

/** 列表顶部工具条：中文字幕开关 / 中文轨时间微调 / 单句循环 / 导出字幕 */
function ZhToolbar({
  showZh,
  disabled,
  loading,
  onChange,
  looping,
  onLoopChange,
  hasZhNative,
  zhOffset,
  onZhOffset,
  onExport
}: {
  showZh: boolean
  disabled: boolean
  loading: boolean
  onChange: (v: boolean) => void
  looping: boolean
  onLoopChange: (v: boolean) => void
  hasZhNative: boolean
  zhOffset: number
  onZhOffset: (delta: number) => void
  onExport: () => void
}): JSX.Element {
  return (
    <div className="subs-toolbar">
      <span className="subs-toolbar-label">中文字幕</span>
      <label className="switch" title={disabled ? '打开一个带字幕的视频后可用' : '显示 / 隐藏中文字幕'}>
        <input
          type="checkbox"
          checked={showZh}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="switch-slider" />
      </label>
      {loading && <span className="subs-toolbar-status">翻译中…</span>}
      <span className="subs-toolbar-spacer" />
      {showZh && hasZhNative && (
        <span className="zh-offset" title="中文字幕时间微调">
          <button className="zh-offset-btn" onClick={() => onZhOffset(-0.5)}>
            -
          </button>
          <span className="zh-offset-value">
            {zhOffset > 0 ? '+' : ''}
            {zhOffset.toFixed(1)}s
          </span>
          <button className="zh-offset-btn" onClick={() => onZhOffset(0.5)}>
            +
          </button>
        </span>
      )}
      <button
        className={looping ? 'icon-btn looping' : 'icon-btn'}
        title={looping ? '关闭单句循环' : '单句循环当前字幕'}
        onClick={() => onLoopChange(!looping)}
      >
        <RepeatIcon />
      </button>
      <button className="icon-btn" title="导出双语字幕（SRT）" disabled={disabled} onClick={onExport}>
        <DownloadIcon />
      </button>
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
  looping,
  onLoopChange,
  hasZhNative,
  zhOffset,
  onZhOffset,
  onExport
}: Props): JSX.Element {
  const rawIdx = activeIdxProp ?? findActiveCueIndex(cues, time)
  const activeIdx = rawIdx < cues.length ? rawIdx : -1
  const activeRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    enabled: windowed,
    count: cues.length,
    getScrollElement: () => panelRef.current,
    estimateSize: () => showZh ? 68 : 46,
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
    <div className="subs-wrap">
      <ZhToolbar
        showZh={showZh}
        disabled={cues.length === 0}
        loading={zhLoading}
        onChange={onShowZhChange}
        looping={looping}
        onLoopChange={onLoopChange}
        hasZhNative={hasZhNative}
        zhOffset={zhOffset}
        onZhOffset={onZhOffset}
        onExport={onExport}
      />
      {cues.length === 0 ? (
        <div className="subtitle-panel empty">
          {hasCaptions ? '打开一个视频，字幕会显示在这里' : '该视频没有英文字幕'}
        </div>
      ) : (
        <div ref={panelRef} className="subtitle-panel" onMouseUp={handleMouseUp}>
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
          ) : cues.map((cue, index) => (
            <div key={index} ref={index === activeIdx ? activeRef : undefined}>
              {renderRow(cue, index)}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** memo：浏览页传 activeIdx 时，只有换句/字幕/生词变化才重渲染整个列表 */
export default memo(SubtitlePanel)
