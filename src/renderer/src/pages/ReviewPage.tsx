import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import { useNavigate } from 'react-router-dom'
import { BookOpen, CheckCircle2, RefreshCw, RotateCcw, Volume2 } from 'lucide-react'
import { api } from '../api'
import { speakWord } from '../speech'
import { lemmatize } from '../lemma'
import type { VocabItem } from '../../../shared/types'
import type { VocabVisualResult } from '../../../shared/vocab-visual'
import { countDue, dayKey, estimateMinutes, isDue, nextLevel, shuffle, todayProgress } from '../../../shared/review'
import { highlightParts } from '../../../shared/highlight'
import PageShell from '../components/PageShell'
import { visualSourceLabel } from '../../../shared/vocab-visual'
import { Button } from '../components/ui/button'
import { Switch } from '../components/ui/switch'
import { Progress } from '../components/ui/progress'
import { Skeleton } from '../components/ui/skeleton'
import { EmptyState } from '../components/ui/empty-state'
import { IconButton } from '../components/ui/icon-button'
import { cn } from '../lib/utils'

/** 超过该位移判定为评分滑动（沿用） */
const GRADE_THRESHOLD = 60

type Phase = 'review' | 'practice' | 'summary'

/** 键盘事件来自输入控件时不处理（Space 在按钮上也交给按钮自己） */
function ignoreKey(e: KeyboardEvent): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return true
  const t = e.target
  if (!(t instanceof HTMLElement)) return false
  if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return true
  if (e.key === ' ' && t.closest('button, [role="button"], [role="switch"], a')) return true
  return false
}

function ReviewVisual({
  item,
  enabled,
  revealed
}: {
  item: VocabItem
  enabled: boolean
  revealed: boolean
}): JSX.Element | null {
  const [visual, setVisual] = useState<VocabVisualResult | null>(null)
  const [loading, setLoading] = useState(false)
  // 图片请求序号：换卡/再次请求后，旧请求（含"换一张"）的结果一律丢弃，
  // 否则点"换一张"后立刻评分，上一张卡的图会出现在下一张卡上
  const reqRef = useRef(0)

  const load = useCallback(
    (refresh: boolean): (() => void) => {
      const req = ++reqRef.current
      let active = true
      const isCurrent = (): boolean => active && reqRef.current === req
      setLoading(true)
      if (!refresh) setVisual(null)
      void api
        .vocabVisualGet({ text: item.text, translation: item.translation, sentence: item.sentence }, refresh)
        .then((result) => {
          if (isCurrent()) setVisual(result)
        })
        .catch(() => {
          /* 换图失败：保留当前图片 */
        })
        .finally(() => {
          if (isCurrent()) setLoading(false)
        })
      return () => {
        active = false
      }
    },
    [item.text, item.translation, item.sentence]
  )

  useEffect(() => {
    if (!enabled) return
    return load(false)
  }, [enabled, load])

  // 答案藏着时只有新词和低等级（≤1）的词露图，熟词不露图，免得图片直接泄露答案
  if (!enabled || !(revealed || (item.reviewLevel ?? 0) <= 1)) return null
  return (
    <div className="flex w-full flex-col gap-1" aria-live="polite">
      <div className="relative grid h-44 place-items-center overflow-hidden rounded-md bg-hover">
        {loading && !visual ? (
          <span className="text-xs text-fg-3">正在匹配图片释义…</span>
        ) : visual?.imageDataUrl ? (
          // 贴满固定高度的框：网格里 h-full 解析不出高度，图片会按自身比例撑高再被裁掉。
          // Mulberry 符号多是黑色剪影：垫白底，深色模式下才看得清
          <img
            src={visual.imageDataUrl}
            alt={`${item.text} 的图片释义`}
            draggable={false}
            className={cn(
              'absolute inset-0 size-full object-contain',
              visual.source !== 'wikipedia' && 'p-4',
              visual.source === 'mulberry' && 'bg-white'
            )}
          />
        ) : visual?.emoji ? (
          <span className="text-6xl leading-none" role="img" aria-label={visual.alt}>
            {visual.emoji}
          </span>
        ) : (
          <div className="flex flex-col items-center gap-1.5">
            <span className="text-xs text-fg-3">暂无可靠配图</span>
            <Button variant="secondary" size="xs" onClick={() => load(true)}>
              重新匹配
            </Button>
          </div>
        )}
      </div>
      {visual && (
        <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-fg-3">
          {visual.sourceUrl ? (
            <button
              type="button"
              className="min-w-0 truncate rounded-xs px-1 transition-colors duration-150 hover:bg-hover hover:text-fg-2"
              onClick={() => void api.openExternal(visual.sourceUrl!)}
              title="打开图片来源页"
            >
              {visual.creator || visualSourceLabel(visual.source)}
              {visual.license ? ` · ${visual.license}` : ''}
            </button>
          ) : (
            <span className="truncate px-1">{visualSourceLabel(visual.source)}</span>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => load(true)}
            className="inline-flex shrink-0 items-center gap-1 rounded-xs px-1 transition-colors duration-150 hover:bg-hover hover:text-fg-2 disabled:opacity-50"
          >
            <RefreshCw className="size-3" />
            换一张
          </button>
        </div>
      )}
    </div>
  )
}

function Stamp({ dx }: { dx: number }): JSX.Element | null {
  if (Math.abs(dx) < 8) return null
  const known = dx > 0
  const strength = Math.min(Math.abs(dx) / GRADE_THRESHOLD, 1)
  return (
    <div
      aria-hidden
      className={cn(
        'pointer-events-none absolute top-5 z-10 rounded-sm border-[3px] px-3 py-1 text-xl font-bold tracking-wide',
        known ? 'left-5 -rotate-12 border-brand text-brand' : 'right-5 rotate-12 border-danger text-danger'
      )}
      style={{ opacity: strength }}
    >
      {known ? '认识' : '不认识'}
    </div>
  )
}

/**
 * 生词复习：默认先藏答案（单词、音标、配图），点卡片或按空格翻面；
 * 判定：按钮"不认识 / 认识"、← / →、按住卡片左右拖动 60px 以上（拖动中盖章）。
 * 评分规则与间隔表不变（shared/review 的 nextLevel）。做完一轮显示小结，
 * "再来一轮"只练本轮不认识的词、不写入调度。
 */
export default function ReviewPage(): JSX.Element {
  const navigate = useNavigate()
  const [queue, setQueue] = useState<VocabItem[] | null>(null)
  const [total, setTotal] = useState(0)
  const [phase, setPhase] = useState<Phase>('review')
  const [flipped, setFlipped] = useState(false)
  // "常显释义"：开着时每张卡直接显示答案（本轮有效，不持久化）
  const [alwaysShow, setAlwaysShow] = useState(false)
  const [result, setResult] = useState({ known: 0, forgot: 0 })
  const [forgotten, setForgotten] = useState<VocabItem[]>([])
  const [imagesEnabled, setImagesEnabled] = useState(true)
  const [today, setToday] = useState<{ reviewed: number; due: number } | null>(null)
  const [dragX, setDragX] = useState(0)
  const [dragging, setDragging] = useState(false)
  const movedRef = useRef(false)

  const refreshToday = useCallback((): void => {
    void Promise.all([api.statsGet(), api.vocabList()])
      .then(([stats, list]) => {
        const now = Date.now()
        setToday({ reviewed: stats[dayKey(now)]?.reviewed ?? 0, due: countDue(list, now) })
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    const now = Date.now()
    void api.vocabList().then((list: VocabItem[]) => {
      const due = shuffle(list.filter((v) => isDue(v, now)))
      setQueue(due)
      setTotal(due.length)
    })
    void api.settingsGet().then((settings) => setImagesEnabled(settings.reviewImages !== false))
    refreshToday()
  }, [refreshToday])

  const item = phase === 'summary' ? null : (queue?.[0] ?? null)
  const revealed = flipped || alwaysShow

  const grade = useCallback(
    (known: boolean): void => {
      if (!item || !queue) return
      // 练习轮（再来一轮）只练不记：不写调度、不计统计
      const saved =
        phase === 'review' ? api.vocabReview(item.id, nextLevel(item.reviewLevel, known)) : Promise.resolve()
      setResult((r) => (known ? { ...r, known: r.known + 1 } : { ...r, forgot: r.forgot + 1 }))
      if (!known) setForgotten((f) => [...f, item])
      setFlipped(false)
      const rest = queue.slice(1)
      setQueue(rest)
      if (rest.length === 0) {
        setPhase('summary')
        if (phase === 'review') void saved.then(refreshToday, refreshToday)
      }
    },
    [item, queue, phase, refreshToday]
  )

  const startPractice = (): void => {
    const words = shuffle(forgotten)
    setForgotten([])
    setResult({ known: 0, forgot: 0 })
    setQueue(words)
    setTotal(words.length)
    setFlipped(false)
    setPhase('practice')
  }

  // 键盘：空格翻面，← 不认识，→ 认识
  useEffect(() => {
    if (!item) return
    const onKey = (e: KeyboardEvent): void => {
      if (ignoreKey(e)) return
      if (e.key === ' ') {
        e.preventDefault()
        if (!e.repeat) setFlipped((f) => !f)
      } else if (e.key === 'ArrowLeft' && !e.repeat) {
        e.preventDefault()
        grade(false)
      } else if (e.key === 'ArrowRight' && !e.repeat) {
        e.preventDefault()
        grade(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [item, grade])

  const onCardMouseDown = (e: React.MouseEvent): void => {
    if (e.button !== 0) return
    // 卡片内按钮不触发拖拽
    if ((e.target as HTMLElement).closest('button')) return
    const startX = e.clientX
    movedRef.current = false
    setDragging(true)
    e.preventDefault() // 阻止拖出文本选区
    const onMove = (ev: MouseEvent): void => {
      const dx = ev.clientX - startX
      if (Math.abs(dx) > 4) movedRef.current = true
      setDragX(dx)
    }
    const onUp = (ev: MouseEvent): void => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      document.removeEventListener('mouseleave', onUp)
      const dx = ev.clientX - startX
      setDragging(false)
      setDragX(0)
      if (dx <= -GRADE_THRESHOLD) grade(false)
      else if (dx >= GRADE_THRESHOLD) grade(true)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    document.addEventListener('mouseleave', onUp)
  }

  const onCardClick = (e: React.MouseEvent): void => {
    if (movedRef.current) return
    if ((e.target as HTMLElement).closest('button')) return
    setFlipped((f) => !f)
  }

  const progress = today ? Math.round(todayProgress(today.reviewed, today.due) * 100) : null
  const desc =
    today === null
      ? '间隔重复记忆卡片'
      : today.due > 0
        ? `今日进度 ${progress}% · 待复习 ${today.due} 个，约 ${estimateMinutes(today.due)} 分钟`
        : `今日进度 ${progress}% · 今天的到期词都复习完了`

  const shell = (children: React.ReactNode, actions?: React.ReactNode): JSX.Element => (
    <PageShell title={phase === 'practice' ? '复习 · 再来一轮' : '复习'} desc={desc} descActions={actions}>
      {children}
    </PageShell>
  )

  if (queue === null) {
    return shell(
      <div className="mx-auto flex w-full max-w-[460px] flex-col gap-4 pt-6">
        <Skeleton className="h-1.5 w-full rounded-full" />
        <Skeleton className="h-80 w-full rounded-lg" />
      </div>
    )
  }

  if (total === 0 && phase === 'review') {
    return shell(
      <EmptyState
        icon={CheckCircle2}
        title="今天没有到期的生词，去看看新视频吧"
        action={
          <Button size="sm" onClick={() => navigate('/browse')}>
            去观看
          </Button>
        }
      />
    )
  }

  if (phase === 'summary' || !item) {
    return shell(
      <div className="flex flex-1 items-center justify-center py-10">
        <div className="flex w-full max-w-[380px] flex-col items-center gap-5 rounded-lg border border-line bg-panel px-8 py-8 text-center">
          <CheckCircle2 className="size-9 text-brand" strokeWidth={1.5} />
          <div className="flex flex-col gap-1">
            <h3 className="text-[17px] font-semibold text-fg">全部复习完了</h3>
            <p className="text-[13px] text-fg-2">共 {result.known + result.forgot} 个词</p>
          </div>
          <div className="grid w-full grid-cols-2 gap-3">
            <div className="flex flex-col gap-0.5 rounded-md bg-brand-soft py-3">
              <span className="text-[26px] font-semibold text-brand tabular-nums">{result.known}</span>
              <span className="text-xs text-fg-2">认识</span>
            </div>
            <div className="flex flex-col gap-0.5 rounded-md bg-danger-soft py-3">
              <span className="text-[26px] font-semibold text-danger tabular-nums">{result.forgot}</span>
              <span className="text-xs text-fg-2">不认识</span>
            </div>
          </div>
          <div className="flex w-full flex-col gap-2">
            {forgotten.length > 0 && (
              <Button onClick={startPractice}>
                <RotateCcw />
                再来一轮
              </Button>
            )}
            <Button variant="secondary" onClick={() => navigate('/vocabulary')}>
              <BookOpen />
              回到生词本
            </Button>
          </div>
          {forgotten.length > 0 && (
            <p className="text-[11px] leading-relaxed text-fg-3">"再来一轮"只练本轮不认识的词，不改变它们的复习时间</p>
          )}
        </div>
      </div>
    )
  }

  const done = total - queue.length
  const same = (t: string): boolean => lemmatize(t.toLowerCase()) === lemmatize(item.text.toLowerCase())

  return shell(
    <div className="flex flex-1 flex-col items-center gap-4 pb-4">
      <div className="flex w-full max-w-[460px] items-center gap-3">
        <Progress value={(done / Math.max(total, 1)) * 100} aria-label="本轮进度" />
        <span className="shrink-0 text-xs text-fg-2 tabular-nums">
          {done + 1} / {total}
        </span>
      </div>
      <div
        role="button"
        tabIndex={-1}
        aria-label={revealed ? '翻回正面' : '翻面看答案'}
        onMouseDown={onCardMouseDown}
        onClick={onCardClick}
        className={cn(
          'relative flex w-full max-w-[460px] cursor-pointer flex-col items-center gap-3 rounded-lg border bg-panel px-6 pt-6 pb-5 text-center shadow-[0_8px_28px_rgba(0,0,0,0.18)] select-none',
          dragging ? 'cursor-grabbing' : 'transition-transform duration-250 ease-out',
          dragging && dragX >= GRADE_THRESHOLD
            ? 'border-brand'
            : dragging && dragX <= -GRADE_THRESHOLD
              ? 'border-danger'
              : 'border-line'
        )}
        style={dragX ? { transform: `translateX(${dragX}px) rotate(${dragX / 40}deg)` } : undefined}
      >
        {dragging && <Stamp dx={dragX} />}
        <ReviewVisual key={item.id} item={item} enabled={imagesEnabled} revealed={revealed} />
        <div className="flex items-center gap-1.5">
          <span className="text-[26px] font-semibold tracking-[-0.01em] text-fg">{item.text}</span>
          <IconButton label="发音" onClick={() => speakWord(item.text)}>
            <Volume2 />
          </IconButton>
        </div>
        {item.phonetic && <div className="-mt-2 font-mono text-[13px] text-fg-3">[{item.phonetic}]</div>}
        {revealed ? (
          <div className="flex w-full flex-col gap-2 border-t border-line pt-3">
            <div className="text-[15px] leading-relaxed text-fg">{item.translation}</div>
            {item.sentence && (
              <div className="text-[13px] leading-relaxed text-fg-2">
                {highlightParts(item.sentence, item.text, same).map((p, i) =>
                  p.hit ? (
                    <mark key={i} className="rounded-xs bg-brand-soft px-0.5 font-medium text-brand">
                      {p.text}
                    </mark>
                  ) : (
                    <span key={i}>{p.text}</span>
                  )
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="pt-2 text-xs text-fg-3">点击卡片或按空格翻面</div>
        )}
      </div>
      <div className="flex w-full max-w-[460px] gap-3">
        <Button
          variant="secondary"
          className="h-10 flex-1 hover:bg-danger-soft hover:text-danger"
          onClick={() => grade(false)}
        >
          不认识
          <kbd className="ml-1 rounded-xs border border-line px-1 font-sans text-[10px] text-fg-3">←</kbd>
        </Button>
        <Button className="h-10 flex-1" onClick={() => grade(true)}>
          认识
          <kbd className="ml-1 rounded-xs border border-white/40 px-1 font-sans text-[10px] text-white/80">→</kbd>
        </Button>
      </div>
      <div className="flex w-full max-w-[460px] items-center justify-between gap-3 text-xs text-fg-3">
        <span>按住卡片：左滑不认识 · 右滑认识</span>
        <label className="flex cursor-pointer items-center gap-2 text-fg-2">
          <Switch checked={alwaysShow} onCheckedChange={setAlwaysShow} aria-label="常显释义" />
          常显释义
        </label>
      </div>
    </div>
  )
}
