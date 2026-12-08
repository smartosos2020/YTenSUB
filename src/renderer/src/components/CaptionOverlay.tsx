import { memo, useCallback, useEffect, useRef, useState, type JSX } from 'react'
import { Cue, findActiveCueIndex } from '../../../shared/captions'
import { CaptionPosition, CaptionTexture } from '../../../shared/types'
import { anchorStyle, clampCaptionPosition, positionFromDrag } from '../lib/caption-position'
import { cn } from '../lib/utils'
import { captionTextureStyle } from '../caption-style'
import WordSpans from './WordSpans'
import { WordSelection } from './SubtitlePanel'

interface Props {
  cues: Cue[]
  /** 播放时间（秒）；与 activeIdx 二选一 */
  time?: number
  /** 当前句序号（父组件已算好时直接传入） */
  activeIdx?: number
  /** 字幕浮层总开关（侧栏底部按钮，关闭时保持挂载、隐藏渲染，拖动位置不丢） */
  hidden?: boolean
  opacity: number
  /** 英文字幕行字号 px */
  fontSize: number
  /** 中文字幕行字号 px */
  zhSize: number
  /** font-family 栈；空字符串表示跟随界面默认等宽字体 */
  fontFamily: string
  /** 英文行字重：400 常规 / 500 适中 / 700 加粗 / 800 特粗 */
  weight: number
  /** 文字阴影 */
  shadow: boolean
  /** 浮层质感：纯色 / 毛玻璃 / 无边框 */
  texture: CaptionTexture
  /** 是否显示中文字幕 */
  showZh: boolean
  /** 与 cues 等长对齐的中文字幕；null 表示尚未就绪 */
  zhLines: (string | null)[] | null
  /** 已加入生词本的单词（小写），字幕中橙色高亮 */
  knownWords: ReadonlySet<string>
  savedTranslations?: ReadonlyMap<string, string>
  onWordSelect: (sel: WordSelection) => void
  /** 悬停取词（悬停 300ms 弹出翻译，设置页开关控制） */
  onWordHover?: (word: string, rect: DOMRect, sentence: string) => void
  /** 悬停/离开字幕（取词时暂停播放防字幕跑走） */
  onCaptionEnter: () => void
  onCaptionLeave: () => void
  /** 保存的浮层位置（底边中点的比例坐标）；null/缺省 = 默认位置 */
  position?: CaptionPosition | null
  /** 拖动结束写回位置；双击空白处复位时传 null */
  onPositionChange?: (p: CaptionPosition | null) => void
  /** 设置页预览：static 定位，不可拖动 */
  inline?: boolean
}

/**
 * 视频画面上的字幕浮层：替代 YouTube 原生字幕，单词可点击翻译。
 * 默认位于进度条上方；按住字幕条空白处可拖动调整位置。
 *
 * 注意：拖动期间必须把 webview 设为 pointer-events:none，否则鼠标进入
 * webview 区域后 mousemove/mouseup 被 guest 页面吞掉，拖拽监听器残留，
 * 再次拖动时偏移量被重复累加（字幕"逃离"鼠标）。
 */
function CaptionOverlay({
  cues,
  time = 0,
  activeIdx,
  hidden = false,
  opacity,
  fontSize,
  zhSize,
  fontFamily,
  weight,
  shadow,
  texture,
  showZh,
  zhLines,
  knownWords,
  savedTranslations,
  onWordSelect,
  onWordHover,
  onCaptionEnter,
  onCaptionLeave,
  position = null,
  onPositionChange,
  inline = false
}: Props): JSX.Element | null {
  const idx = activeIdx ?? findActiveCueIndex(cues, time)
  const [pos, setPos] = useState<CaptionPosition | null>(position)
  const posRef = useRef(pos)
  posRef.current = pos
  const rootRef = useRef<HTMLDivElement>(null)
  // 设置保存/重读后跟随外部值
  useEffect(() => setPos(position), [position?.x, position?.y]) // eslint-disable-line react-hooks/exhaustive-deps
  const cleanupRef = useRef<(() => void) | null>(null)
  // 稳定引用：拖动浮层（每帧 setOffset）时 WordSpans 的 memo 不失效
  const handleWord = useCallback(
    (word: string, rect: DOMRect, sentence: string) => onWordSelect({ text: word, rect, sentence }),
    [onWordSelect]
  )

  const endDrag = (): void => {
    cleanupRef.current?.()
    cleanupRef.current = null
  }

  useEffect(() => endDrag, [])

  const onMouseDown = (e: React.MouseEvent): void => {
    if (inline) return
    // 单词留给点击翻译，只有字幕条空白处可以拖动
    if ((e.target as HTMLElement).closest('.word')) return
    const root = rootRef.current
    const box = (root?.offsetParent as HTMLElement | null)?.getBoundingClientRect()
    if (!root || !box || box.width <= 0 || box.height <= 0) return
    endDrag() // 防御：清掉可能残留的上一次拖拽
    const wv = document.querySelector<HTMLElement>('.webview')
    if (wv) wv.style.pointerEvents = 'none'
    let start = posRef.current
    if (!start) {
      const r = root.getBoundingClientRect()
      start = clampCaptionPosition({
        x: (r.left + r.width / 2 - box.left) / box.width,
        y: (r.bottom - box.top) / box.height
      })
    }
    const origin = { startX: e.clientX, startY: e.clientY, pos: start }
    let moved = false
    const onMove = (ev: MouseEvent): void => {
      moved = true
      setPos(
        positionFromDrag(origin.pos, ev.clientX - origin.startX, ev.clientY - origin.startY, box)
      )
    }
    const onUp = (): void => {
      endDrag()
      if (moved && posRef.current) onPositionChange?.(posRef.current)
    }
    cleanupRef.current = () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      document.removeEventListener('mouseleave', onUp)
      if (wv) wv.style.pointerEvents = ''
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    document.addEventListener('mouseleave', onUp)
    e.preventDefault()
  }

  /** 双击空白处复位到默认位置 */
  const onDoubleClick = (e: React.MouseEvent): void => {
    if (inline || (e.target as HTMLElement).closest('.word')) return
    setPos(null)
    onPositionChange?.(null)
  }

  /** 悬停单词时摘掉拖动提示（否则原生 tooltip 会遮挡翻译弹窗），空白处才显示 */
  const toggleDragTip = (e: React.MouseEvent): void => {
    const el = e.currentTarget as HTMLElement
    const onWord = !!(e.target as HTMLElement).closest('.word')
    const has = el.hasAttribute('title')
    if (inline) return
    if (onWord && has) el.removeAttribute('title')
    else if (!onWord && !has) el.setAttribute('title', '按住空白处可拖动')
  }

  const cue = cues[idx]
  if (hidden || idx === -1 || !cue) return null
  const zhText = showZh ? (zhLines?.[idx] ?? null) : null
  const lineStyle: React.CSSProperties = {
    ...captionTextureStyle(texture, opacity),
    ...(shadow ? {} : { textShadow: 'none' })
  }
  const anchored = !inline ? anchorStyle(pos) : undefined
  const dragProps = inline
    ? {}
    : {
        onMouseDown,
        onDoubleClick,
        onMouseOver: toggleDragTip,
        title: '按住空白处可拖动'
      }
  const lineCls =
    'pointer-events-auto max-w-full select-text rounded-lg px-3.5 py-1 text-center leading-[1.6] text-white [text-shadow:0_1px_3px_rgba(0,0,0,.6)]'
  return (
    <div
      ref={rootRef}
      className={cn(
        'ui-v2 flex justify-center font-mono',
        inline
          ? 'static'
          : 'pointer-events-none absolute inset-x-0 bottom-[72px] z-20'
      )}
      style={anchored ? { ...anchored, width: '100%' } : undefined}
    >
      {/* 悬停事件挂在 stack 上：英中两行之间移动不会触发 leave/enter 抖动 */}
      <div
        className="caption-stack flex max-w-[80%] flex-col items-center"
        style={fontFamily ? { fontFamily } : undefined}
        onMouseEnter={onCaptionEnter}
        onMouseLeave={onCaptionLeave}
      >
        <div
          className={cn('caption-line', lineCls, !inline && 'cursor-move')}
          style={{ ...lineStyle, fontSize, fontWeight: weight === 400 ? undefined : weight }}
          {...dragProps}
        >
          <WordSpans
            text={cue.text}
            sentence={cue.text}
            knownWords={knownWords}
            savedTranslations={savedTranslations}
            onWord={handleWord}
            onWordHover={onWordHover}
          />
        </div>
        {zhText && (
          <div
            className={cn('caption-line', lineCls, 'mt-0.5 text-white/[.78]', !inline && 'cursor-move')}
            style={{ ...lineStyle, fontSize: zhSize }}
            {...dragProps}
          >
            {zhText}
          </div>
        )}
      </div>
    </div>
  )
}

export default memo(CaptionOverlay)
