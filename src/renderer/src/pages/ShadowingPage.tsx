import { memo, useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api, VOCAB_CHANGED_EVENT } from '../api'
import { speakText } from '../speech'
import { playGuestSegment, stopGuestSegment } from '../guest-audio'
import { ShadowingItem, ShadowingScript, VocabItem } from '../../../shared/types'
import { toKnownLemmas, findSavedByLemma, useLemmaVersion } from '../lemma'
import { setsEqual, useStableByContent } from '../lib/stable'
import WordSpans from '../components/WordSpans'
import TranslatePopup from '../components/TranslatePopup'
import { WordSelection } from '../components/SubtitlePanel'
import BackIcon from '../components/icons/BackIcon'
import PageShell from '../components/PageShell'
import bgmUrl from '../assets/bgm.mp3'

/** 每句预估朗读时长（秒）：按词数估算，下限 2.5s；播放调速在此基础上缩放 */
function estDuration(text: string): number {
  const words = text.trim().split(/\s+/).length
  return Math.max(2.5, words / 2.4)
}

interface ShadowLineProps {
  item: ShadowingItem
  index: number
  active: boolean
  /** 该句是新场景的第一句：显示场景标题 */
  newScene: boolean
  showZh: boolean
  knownWords: ReadonlySet<string>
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
  onSeekLine,
  onWord
}: ShadowLineProps): JSX.Element {
  return (
    <div>
      {newScene && <div className="shadow-scene">场景 {item.scene}</div>}
      <div className={active ? 'shadow-line active' : 'shadow-line'} onClick={() => onSeekLine(index)}>
        <div className="shadow-en">
          <WordSpans text={item.text} sentence={item.text} knownWords={knownWords} onWord={onWord} />
        </div>
        {showZh && item.zh && <div className="shadow-zh">{item.zh}</div>}
      </div>
    </div>
  )
})

/**
 * 跟读练习页：提词器式播放器。
 * 播放 = 脚本按预估时长自动滚动（速度可调）；原声 = raw 脚本（原始字幕）经 guest-audio 桥
 * 播放视频对应片段，其余策略的脚本走系统 TTS 朗读当前句（发音参考）；
 * BGM 独立循环播放，不受调速影响。currentTime 抽象为 position，
 * 将来接入音轨（LLM 语音）时只需把 position 的时间源换成 audio.currentTime。
 */
export default function ShadowingPage(): JSX.Element {
  const [searchParams] = useSearchParams()
  const videoId = searchParams.get('v') ?? ''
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
  const speedRef = useRef(speed)
  speedRef.current = speed

  useEffect(() => {
    setLoaded(false)
    setScript(null)
    setPosition(0)
    setPlaying(false)
    if (!videoId) {
      setLoaded(true)
      return
    }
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

  // 播放推进：100ms 步进，播完自动停止并回到开头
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
    document
      .querySelector('.shadow-line.active')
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

  // 生词本：脚本里的生词橙色高亮（已掌握的满级单词不再高亮），增删后事件刷新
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

  // 高亮集合：未掌握的生词（小写）；内容不变时沿用旧引用，脚本行 memo 不失效
  const lemmaVersion = useLemmaVersion()
  // eslint-disable-next-line react-hooks/exhaustive-deps -- lemmaVersion：词形库就绪后重算
  const knownLemmas = useMemo(() => toKnownLemmas(vocabList), [vocabList, lemmaVersion])
  const vocabWords = useStableByContent(knownLemmas, setsEqual)

  // 行回调保持稳定引用，ShadowLine 的 memo 才有效
  const seekLine = useCallback((i: number) => setPosition(starts[i] ?? 0), [starts])
  // 点词打开翻译弹窗；不触发行的跳转定位
  const selectWord = useCallback(
    (word: string, rect: DOMRect, sentence: string) => setSelection({ text: word, rect, sentence }),
    []
  )

  if (!loaded) return <div className="page">加载中…</div>

  if (!script) {
    return (
      <PageShell
        title="跟读练习"
        desc='跟随提词器朗读练习；"原声"为 TTS 示范音'
        actions={
          <button className="icon-btn" title="返回收藏" onClick={() => navigate('/favorites')}>
            <BackIcon />
          </button>
        }
      >
        <div className="empty-hint">该视频还没有跟读脚本，请到收藏页点击卡片上的跟读按钮生成</div>
      </PageShell>
    )
  }

  const atEnd = position >= total

  const togglePlay = (): void => {
    if (atEnd) setPosition(0)
    // raw 脚本暂停提词器时同步停掉 guest 原声片段
    if (playing && script.generatedBy === 'raw') stopGuestSegment()
    setPlaying(!playing)
  }

  const stop = (): void => {
    if (script.generatedBy === 'raw') stopGuestSegment()
    setPlaying(false)
    setPosition(0)
  }

  return (
    <PageShell
      fill
      title={script.title || '跟读练习'}
      desc={
        `跟随提词器朗读练习；共 ${script.items.length} 句 · ` +
        (script.generatedBy === 'llm'
          ? '由 LLM 生成'
          : script.generatedBy === 'raw'
            ? '直接使用原始字幕'
            : script.llmError
              ? `LLM 调用失败（${script.llmError}），已回退本地规则生成`
              : '由本地规则生成（当前策略未使用 LLM）') +
        (script.generatedBy === 'raw' ? '；"原声"为视频对应片段' : '；"原声"为 TTS 示范音')
      }
      actions={
        <button className="icon-btn" title="返回收藏" onClick={() => navigate('/favorites')}>
          <BackIcon />
        </button>
      }
    >
      <div className="shadow-script">
        {script.items.map((it, i) => (
          <ShadowLine
            key={i}
            item={it}
            index={i}
            active={i === currentIdx}
            newScene={sceneStarts[i] ?? false}
            showZh={showZh}
            knownWords={vocabWords}
            onSeekLine={seekLine}
            onWord={selectWord}
          />
        ))}
      </div>
      <div className="shadow-player">
        <input
          className="shadow-progress"
          type="range"
          min={0}
          max={total}
          step={0.1}
          value={position}
          onChange={(e) => setPosition(Number(e.target.value))}
        />
        <div className="shadow-controls">
          <button onClick={togglePlay}>{playing ? '暂停' : '播放'}</button>
          <button onClick={stop}>停止</button>
          <button
            className={voiceOn ? 'selected' : ''}
            title={
              script.generatedBy === 'raw'
                ? '原声开关：开启后播放时每句自动放视频对应片段'
                : '原声开关：开启后播放时每句自动 TTS 朗读'
            }
            onClick={() => setVoiceOn(!voiceOn)}
          >
            原声
          </button>
          <label className="shadow-speed">
            速度
            <input
              type="range"
              min={0.5}
              max={2}
              step={0.25}
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
            />
            {speed.toFixed(2).replace(/0+$/, '').replace(/\.$/, '.0')}x
          </label>
          <button onClick={() => setBgmOn(!bgmOn)}>音乐：{bgmOn ? '开' : '关'}</button>
          <button
            className={showZh ? 'selected' : ''}
            title="显示 / 隐藏脚本中文"
            onClick={() => setShowZh(!showZh)}
          >
            中文
          </button>
        </div>
      </div>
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
