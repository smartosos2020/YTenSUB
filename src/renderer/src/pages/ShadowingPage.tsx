import { memo, useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  Ellipsis,
  Languages,
  Mic,
  Music,
  Pause,
  Play,
  Square,
  Star,
  Volume2
} from 'lucide-react'
import { api, VOCAB_CHANGED_EVENT } from '../api'
import { speakText } from '../speech'
import { playGuestSegment, stopGuestSegment } from '../guest-audio'
import { ShadowingItem, ShadowingScript, VocabItem } from '../../../shared/types'
import { MORE_RATES, RATE_PRESETS } from '../../../shared/sentence-nav'
import { formatSubtitleGloss } from '../../../shared/subtitle-gloss'
import { toKnownLemmas, findSavedByLemma, lemmatize, useLemmaVersion } from '../lemma'
import { mapsEqual, setsEqual, useStableByContent } from '../lib/stable'
import WordSpans from '../components/WordSpans'
import TranslatePopup from '../components/TranslatePopup'
import { WordSelection } from '../components/SubtitlePanel'
import PageShell from '../components/PageShell'
import { IconButton } from '../components/ui/icon-button'
import { Segmented } from '../components/ui/segmented'
import { Slider } from '../components/ui/slider'
import { Skeleton } from '../components/ui/skeleton'
import { EmptyState } from '../components/ui/empty-state'
import { Button } from '../components/ui/button'
import { Tip } from '../components/ui/tip'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '../components/ui/dropdown-menu'
import { keepFocus, cn } from '../lib/utils'
import bgmUrl from '../assets/bgm.mp3'

/** 每句预估朗读时长（秒）：按词数估算，下限 2.5s；播放调速在此基础上缩放 */
function estDuration(text: string): number {
  const words = text.trim().split(/\s+/).length
  return Math.max(2.5, words / 2.4)
}

function generatedByLabel(script: ShadowingScript): string {
  if (script.generatedBy === 'llm') return '由 LLM 生成'
  if (script.generatedBy === 'raw') return '直接使用原始字幕'
  if (script.llmError) return `LLM 调用失败（${script.llmError}），已回退本地规则生成`
  return '由本地规则生成（当前策略未使用 LLM）'
}

function shortGeneratedBy(script: ShadowingScript): string {
  if (script.generatedBy === 'llm') return 'LLM 生成'
  if (script.generatedBy === 'raw') return '原始字幕'
  return '规则生成'
}

interface ShadowLineProps {
  item: ShadowingItem
  index: number
  active: boolean
  /** 该句是新场景的第一句：显示场景标题 */
  newScene: boolean
  showZh: boolean
  knownWords: ReadonlySet<string>
  savedTranslations: ReadonlyMap<string, string>
  onSeekLine: (index: number) => void
  onWord: (word: string, rect: DOMRect, sentence: string) => void
}

/** 单句脚本行：memo 化，播放推进（100ms 一次）时只有当前句变化的两行重渲染 */
const ShadowLine = memo(function ShadowLine({
  item,
  index,
  active,
  newScene,
  showZh,
  knownWords,
  savedTranslations,
  onSeekLine,
  onWord
}: ShadowLineProps): JSX.Element {
  return (
    <div>
      {newScene && (
        <div className="px-4 pt-5 pb-1.5 text-[11px] font-medium tracking-wide text-fg-3 uppercase">
          场景 {item.scene}
        </div>
      )}
      <div
        data-active={active || undefined}
        className={cn(
          'relative cursor-pointer rounded-md py-2.5 pr-4 pl-5 transition-colors duration-150',
          active ? 'bg-brand-soft' : 'hover:bg-hover'
        )}
        onClick={() => onSeekLine(index)}
      >
        {active && <span aria-hidden className="absolute top-2.5 bottom-2.5 left-1.5 w-[3px] rounded-full bg-brand" />}
        <div
          className={cn(
            'leading-relaxed transition-colors duration-150',
            active ? 'text-[21px] font-medium text-fg' : 'text-[17px] text-fg-3'
          )}
        >
          <WordSpans
            text={item.text}
            sentence={item.text}
            knownWords={knownWords}
            savedTranslations={savedTranslations}
            onWord={onWord}
          />
        </div>
        {showZh && item.zh && (
          <div className={cn('mt-1 text-[13px] leading-relaxed', active ? 'text-fg-2' : 'text-fg-3')}>{item.zh}</div>
        )}
      </div>
    </div>
  )
})

const rateLabel = (rate: number): string => `${rate}×`

/** 跟读页底部控制条：与观看页切句条同一套组件（图标按钮 + 倍速分段 + ⋯） */
function ShadowingBar({
  playing,
  atEnd,
  position,
  total,
  speed,
  voiceOn,
  bgmOn,
  showZh,
  raw,
  onTogglePlay,
  onStop,
  onSeek,
  onSpeed,
  onVoice,
  onBgm,
  onZh
}: {
  playing: boolean
  atEnd: boolean
  position: number
  total: number
  speed: number
  voiceOn: boolean
  bgmOn: boolean
  showZh: boolean
  raw: boolean
  onTogglePlay: () => void
  onStop: () => void
  onSeek: (p: number) => void
  onSpeed: (s: number) => void
  onVoice: () => void
  onBgm: () => void
  onZh: () => void
}): JSX.Element {
  const preset = (RATE_PRESETS as readonly number[]).includes(speed) ? String(speed) : null
  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-line bg-app px-1 pt-3 pb-4">
      <div className="flex items-center gap-3">
        <Slider
          min={0}
          max={Math.max(total, 0.1)}
          step={0.1}
          value={[Math.min(position, total)]}
          onValueChange={([v]) => onSeek(v)}
          aria-label="跟读进度"
        />
        <span className="w-24 shrink-0 text-right text-xs text-fg-3 tabular-nums">
          {fmt(position)} / {fmt(total)}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <IconButton label={playing ? '暂停' : atEnd ? '从头播放' : '播放'} onClick={onTogglePlay} onMouseDown={keepFocus}>
          {playing ? <Pause /> : <Play />}
        </IconButton>
        <IconButton label="停止" onClick={onStop} onMouseDown={keepFocus}>
          <Square />
        </IconButton>
        <span className="mx-1 h-4 w-px bg-line" aria-hidden />
        <IconButton
          label={raw ? '原声：播放时每句自动放视频对应片段' : '原声：播放时每句自动朗读'}
          active={voiceOn}
          onClick={onVoice}
          onMouseDown={keepFocus}
        >
          {raw ? <Volume2 /> : <Mic />}
        </IconButton>
        <IconButton label={bgmOn ? '背景音乐：开' : '背景音乐：关'} active={bgmOn} onClick={onBgm} onMouseDown={keepFocus}>
          <Music />
        </IconButton>
        <IconButton label="显示 / 隐藏脚本中文" active={showZh} onClick={onZh} onMouseDown={keepFocus}>
          <Languages />
        </IconButton>
        <div className="ml-auto flex items-center gap-1">
          <Segmented
            ariaLabel="跟读速度"
            value={preset}
            onChange={(v) => onSpeed(Number(v))}
            options={RATE_PRESETS.map((r) => ({ value: String(r), label: rateLabel(r) }))}
          />
          <DropdownMenu>
            <Tip label="更多速度">
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="更多速度"
                  className={cn(
                    'inline-flex h-7 items-center gap-1 rounded-[8px] px-1.5 text-xs text-fg-2 transition-colors duration-150 hover:bg-hover',
                    preset === null && 'bg-hover-2 text-fg'
                  )}
                  onMouseDown={keepFocus}
                >
                  {preset === null ? rateLabel(speed) : <Ellipsis className="size-4" />}
                </button>
              </DropdownMenuTrigger>
            </Tip>
            <DropdownMenuContent align="end" className="ui-v2">
              {MORE_RATES.map((r) => (
                <DropdownMenuCheckboxItem key={r} checked={speed === r} onCheckedChange={() => onSpeed(r)}>
                  {rateLabel(r)}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </div>
  )
}

function fmt(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** 无 v 参数：已生成脚本的列表（侧栏入口） */
function ScriptList(): JSX.Element {
  const navigate = useNavigate()
  const [list, setList] = useState<ShadowingScript[] | null>(null)
  useEffect(() => {
    void api
      .shadowingList()
      .then((l) => setList([...l].sort((a, b) => b.generatedAt - a.generatedAt)))
      .catch(() => setList([]))
  }, [])
  return (
    <PageShell v2 title="跟读" desc="跟随提词器朗读练习；脚本在收藏页的视频卡片上生成">
      {list === null ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-16 rounded-md" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <EmptyState
          icon={Mic}
          title='还没有跟读脚本。在收藏页视频卡片的"⋯"菜单里选"跟读"生成'
          action={
            <Button size="sm" onClick={() => navigate('/favorites')}>
              <Star />
              去收藏
            </Button>
          }
        />
      ) : (
        <div className="flex flex-col gap-2">
          {list.map((s) => (
            <button
              key={s.videoId}
              type="button"
              onClick={() => navigate(`/shadowing?v=${encodeURIComponent(s.videoId)}&from=list`)}
              className="flex items-center gap-3 rounded-md border border-line bg-panel px-4 py-3 text-left transition-colors duration-150 hover:border-line-2 hover:bg-hover"
            >
              <Mic className="size-4 shrink-0 text-fg-3" />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[13.5px] font-medium text-fg">{s.title || s.videoId}</span>
                <span className="text-xs text-fg-3">
                  {s.items.length} 句 · {shortGeneratedBy(s)} · {new Date(s.generatedAt).toLocaleDateString()}
                </span>
              </div>
              <Play className="size-4 shrink-0 text-fg-3" />
            </button>
          ))}
        </div>
      )}
    </PageShell>
  )
}

/**
 * 跟读练习页：没有 v 参数时是脚本列表；有 v 时是提词器式播放器。
 * 播放 = 脚本按预估时长自动滚动（速度可调）；原声 = raw 脚本（原始字幕）经 guest-audio 桥
 * 播放视频对应片段，其余策略的脚本走系统 TTS 朗读当前句（发音参考）；
 * BGM 独立循环播放，不受调速影响。
 */
export default function ShadowingPage(): JSX.Element {
  const [searchParams] = useSearchParams()
  const videoId = searchParams.get('v') ?? ''
  if (!videoId) return <ScriptList />
  return <ShadowingPlayer key={videoId} videoId={videoId} fromList={searchParams.get('from') === 'list'} />
}

function ShadowingPlayer({ videoId, fromList }: { videoId: string; fromList: boolean }): JSX.Element {
  const navigate = useNavigate()
  const [script, setScript] = useState<ShadowingScript | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [position, setPosition] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [bgmOn, setBgmOn] = useState(true)
  // 原声开关：按下常开，播放时每滚到一句自动读该句；与播放/暂停/停止互不干扰
  const [voiceOn, setVoiceOn] = useState(false)
  // 中文行开关：默认显示
  const [showZh, setShowZh] = useState(true)
  // 生词高亮与取词弹窗
  const [vocabList, setVocabList] = useState<VocabItem[]>([])
  const [selection, setSelection] = useState<WordSelection | null>(null)
  const bgmRef = useRef<HTMLAudioElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const speedRef = useRef(speed)
  speedRef.current = speed

  // 从哪来回哪去：脚本列表进来回列表，收藏卡片进来回收藏
  const back = (): void => void navigate(fromList ? '/shadowing' : '/favorites')
  const backLabel = fromList ? '返回跟读列表' : '返回收藏'

  useEffect(() => {
    void api.shadowingGet(videoId).then((s) => {
      setScript((s as ShadowingScript | null) ?? null)
      setLoaded(true)
    })
  }, [videoId])

  // 每句的起止时间（秒）与总时长：脚本加载时算一次，播放推进时不再逐句 split 文本
  const { starts, ends, total } = useMemo(() => {
    const items = script?.items ?? []
    const starts: number[] = []
    const ends: number[] = []
    let acc = 0
    for (const it of items) {
      starts.push(acc)
      acc += estDuration(it.text)
      ends.push(acc)
    }
    return { starts, ends, total: acc }
  }, [script])

  // 各句是否为新场景的第一句（场景标题）
  const sceneStarts = useMemo(
    () =>
      (script?.items ?? []).map(
        (it, i, items) => it.scene !== undefined && (i === 0 || it.scene !== items[i - 1].scene)
      ),
    [script]
  )

  // 当前句：第一个结束时间晚于 position 的句子（ends 递增，二分查找）
  const currentIdx = useMemo(() => {
    if (ends.length === 0) return -1
    let lo = 0
    let hi = ends.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (position < ends[mid]) hi = mid
      else lo = mid + 1
    }
    return lo
  }, [position, ends])

  // 播放推进：100ms 步进，播完自动停止
  useEffect(() => {
    if (!playing) return
    const timer = setInterval(() => {
      setPosition((p) => {
        const next = p + 0.1 * speedRef.current
        if (next >= total) {
          setPlaying(false)
          return total
        }
        return next
      })
    }, 100)
    return () => clearInterval(timer)
  }, [playing, total])

  // 当前句滚动到可视区中央
  useEffect(() => {
    if (currentIdx < 0) return
    scrollRef.current
      ?.querySelector('[data-active]')
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [currentIdx])

  // BGM：独立于脚本滚动，仅随播放/开关状态启停
  useEffect(() => {
    const bgm = bgmRef.current
    if (!bgm) return
    bgm.volume = 0.22
    if (playing && bgmOn) void bgm.play().catch(() => {})
    else bgm.pause()
  }, [playing, bgmOn])

  /** 原声：raw 脚本（原始字幕）播放视频对应片段；其余策略的脚本是清洗过的文本，走 TTS 示范音 */
  const speakCurrent = useCallback((): void => {
    if (currentIdx < 0 || !script) return
    const it = script.items[currentIdx]
    if (script.generatedBy === 'raw' && playGuestSegment(script.videoId, it.start, it.dur)) {
      return
    }
    speakText(it.text)
  }, [currentIdx, script])

  // 原声常开时：播放中每滚到一句自动读该句（切换句子/开关/播放状态变化都会触发）
  useEffect(() => {
    if (voiceOn && playing) speakCurrent()
  }, [voiceOn, playing, speakCurrent])

  // 生词本：脚本里的生词高亮（已掌握的满级单词不再高亮），增删后事件刷新
  useEffect(() => {
    const load = (): void => {
      void api
        .vocabList()
        .then((list: VocabItem[]) => setVocabList(list))
        .catch(() => {})
    }
    load()
    window.addEventListener(VOCAB_CHANGED_EVENT, load)
    return () => window.removeEventListener(VOCAB_CHANGED_EVENT, load)
  }, [])

  // 高亮集合与 gloss 注释（与观看页一致）；内容不变时沿用旧引用，脚本行 memo 不失效
  const lemmaVersion = useLemmaVersion()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- lemmaVersion：词形库就绪后重算
  const knownLemmas = useMemo(() => toKnownLemmas(vocabList), [vocabList, lemmaVersion])
  const glossMap = useMemo(
    () => new Map(vocabList.map((item) => [lemmatize(item.text), formatSubtitleGloss(item.translation)])),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 同上
    [vocabList, lemmaVersion]
  )
  const vocabWords = useStableByContent(knownLemmas, setsEqual)
  const savedTranslations = useStableByContent(glossMap, mapsEqual)

  // 行回调保持稳定引用，ShadowLine 的 memo 才有效
  const seekLine = useCallback((i: number) => setPosition(starts[i] ?? 0), [starts])
  // 点词打开翻译弹窗；不触发行的跳转定位
  const selectWord = useCallback(
    (word: string, rect: DOMRect, sentence: string) => setSelection({ text: word, rect, sentence }),
    []
  )

  const backButton = (
    <IconButton label={backLabel} onClick={back}>
      <ArrowLeft />
    </IconButton>
  )

  if (!loaded) {
    return (
      <PageShell v2 fill title="跟读" lead={backButton}>
        <div className="flex flex-col gap-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-12 rounded-md" />
          ))}
        </div>
      </PageShell>
    )
  }

  if (!script) {
    return (
      <PageShell v2 title="跟读" desc='跟随提词器朗读练习；"原声"为 TTS 示范音' lead={backButton}>
        <EmptyState
          icon={Mic}
          title="该视频还没有跟读脚本，请到收藏页点击卡片上的跟读按钮生成"
          action={
            <Button size="sm" onClick={() => navigate('/favorites')}>
              <Star />
              去收藏
            </Button>
          }
        />
      </PageShell>
    )
  }

  const atEnd = position >= total
  const raw = script.generatedBy === 'raw'

  const togglePlay = (): void => {
    if (atEnd) setPosition(0)
    // raw 脚本暂停提词器时同步停掉 guest 原声片段
    if (playing && raw) stopGuestSegment()
    setPlaying(!playing)
  }

  const stop = (): void => {
    if (raw) stopGuestSegment()
    setPlaying(false)
    setPosition(0)
  }

  return (
    <PageShell
      v2
      fill
      lead={backButton}
      title={script.title || '跟读练习'}
      desc={
        `跟随提词器朗读练习；共 ${script.items.length} 句 · ${generatedByLabel(script)}` +
        (raw ? '；"原声"为视频对应片段' : '；"原声"为 TTS 示范音')
      }
    >
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto pb-[30vh] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {script.items.map((it, i) => (
          <ShadowLine
            key={i}
            item={it}
            index={i}
            active={i === currentIdx}
            newScene={sceneStarts[i] ?? false}
            showZh={showZh}
            knownWords={vocabWords}
            savedTranslations={savedTranslations}
            onSeekLine={seekLine}
            onWord={selectWord}
          />
        ))}
      </div>
      <ShadowingBar
        playing={playing}
        atEnd={atEnd}
        position={position}
        total={total}
        speed={speed}
        voiceOn={voiceOn}
        bgmOn={bgmOn}
        showZh={showZh}
        raw={raw}
        onTogglePlay={togglePlay}
        onStop={stop}
        onSeek={setPosition}
        onSpeed={setSpeed}
        onVoice={() => setVoiceOn((v) => !v)}
        onBgm={() => setBgmOn((v) => !v)}
        onZh={() => setShowZh((v) => !v)}
      />
      <audio ref={bgmRef} src={bgmUrl} loop />
      {selection && (
        <TranslatePopup
          key={selection.text}
          text={selection.text}
          rect={selection.rect}
          sentence={selection.sentence}
          video={{ videoId: script.videoId, title: script.title }}
          time={script.items[Math.max(0, currentIdx)]?.start ?? 0}
          savedItem={findSavedByLemma(vocabList, selection.text)}
          onClose={() => setSelection(null)}
        />
      )}
    </PageShell>
  )
}
