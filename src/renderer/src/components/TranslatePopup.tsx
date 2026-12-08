import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react'
import { Check, Copy, Volume2, X } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '../api'
import { cn } from '@renderer/lib/utils'
import { IconButton } from '@renderer/components/ui/icon-button'
import { partsOfSpeech, wordTierFromRank, type WordTier } from '../../../shared/word-tags'
import { speakWord } from '../speech'
import { lemmatize, loadLemmatizer } from '../lemma'
import { TranslateResult, VocabItem } from '../../../shared/types'

export interface PopupVideoInfo {
  videoId: string
  title: string
}

interface Props {
  text: string
  rect: DOMRect
  sentence: string
  video: PopupVideoInfo
  time: number
  /** 文本已在生词本中时传入对应条目，底部按钮变为"移出生词本" */
  savedItem: VocabItem | null
  onClose: () => void
  /** 悬停取词模式：鼠标进出弹窗（离开字幕后移入弹窗不关窗） */
  onEnter?: () => void
  onLeave?: () => void
  /** 该词在当前视频字幕中出现的次数；跟读页、设置页不传 */
  occurrences?: number
}

const SOURCE_LABEL: Record<string, string> = {
  local: '本地词典',
  google: 'Google',
  llm: 'LLM'
}

const BTN =
  'inline-flex h-8 cursor-pointer items-center justify-center rounded-sm px-3 text-[13px] font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50'

export default function TranslatePopup({
  text,
  rect,
  sentence,
  video,
  time,
  savedItem,
  onClose,
  onEnter,
  onLeave,
  occurrences
}: Props): JSX.Element {
  const [result, setResult] = useState<TranslateResult | null | 'loading'>('loading')
  const [saved, setSaved] = useState(false)
  const [removed, setRemoved] = useState(false)
  const [copied, setCopied] = useState(false)
  const [tier, setTier] = useState<WordTier | null>(null)
  // 语境释义（按需触发，省 token）：LLM 启用且有所在句子时显示入口
  const [ctxTrans, setCtxTrans] = useState<string | 'loading' | null>(null)
  const [llmOn, setLlmOn] = useState(false)
  const ref = useRef<HTMLDivElement | null>(null)
  // 延时关闭/复制提示的定时器：卸载时统一清掉。弹窗按 selection.text 做 key，
  // 旧弹窗遗留的 1.2s 关闭倒计时不能关掉随后打开的新弹窗（并误触发恢复播放）
  const aliveRef = useRef(true)
  const timersRef = useRef<number[]>([])
  const later = useCallback((fn: () => void, ms: number): void => {
    if (!aliveRef.current) return
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id)
      fn()
    }, ms)
    timersRef.current.push(id)
  }, [])
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      for (const id of timersRef.current) window.clearTimeout(id)
      timersRef.current = []
    }
  }, [])

  useEffect(() => {
    api
      .settingsGet()
      .then((s) => setLlmOn((s.enabledTranslators ?? []).includes('llm')))
      .catch(() => {})
  }, [])

  // 词频档位：按原词查，查不到再查词元；卸载后作废
  useEffect(() => {
    let alive = true
    setTier(null)
    void Promise.resolve()
      .then(() => api.dictRank(text, lemmatize(text)))
      .then((rank) => alive && setTier(wordTierFromRank(rank)))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [text])

  const askContext = (): void => {
    if (ctxTrans) return
    setCtxTrans('loading')
    void api
      .translateContext(text, sentence)
      .then((r) => setCtxTrans(r ?? null))
      .catch(() => setCtxTrans(null))
  }

  useEffect(() => {
    let alive = true
    api
      .translate(text)
      .then((r) => alive && setResult(r))
      .catch(() => alive && setResult(null))
    return () => {
      alive = false
    }
  }, [text])

  // 设置项：打开弹窗自动朗读发音
  useEffect(() => {
    api
      .settingsGet()
      .then((s) => {
        if (s.autoSpeakOnLookup) speakWord(text)
      })
      .catch(() => {})
  }, [text])

  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent): void => {
      if (ref.current && ref.current.contains(e.target as Node)) return
      // 点了另一个单词：由新弹窗接管，不走关闭（避免视频播放/暂停抖动）
      if ((e.target as HTMLElement).closest?.('.word')) return
      onClose()
    }
    document.addEventListener('mousedown', onDocMouseDown)
    return () => document.removeEventListener('mousedown', onDocMouseDown)
  }, [onClose])

  const add = useCallback(async (manual: boolean): Promise<void> => {
    if (!result || result === 'loading') return
    // 统一存词元：running/ran 都归并到 run，高亮与复习按词元关联（词形库懒加载，落库前确保就绪）
    await loadLemmatizer().catch(() => {})
    await api.vocabAdd({
      text: lemmatize(text),
      translation: result.translation,
      phonetic: result.phonetic,
      videoId: video.videoId,
      videoTitle: video.title,
      timestamp: Math.floor(time),
      sentence
    })
    if (!aliveRef.current) return
    setSaved(true)
    // 自动收词（autoCollectWord）静默，只有手动点击才弹 Toast
    if (manual) toast('已收入生词本')
    later(onClose, 1200)
  }, [result, text, video.videoId, video.title, time, sentence, onClose, later])

  // 设置项：翻译成功且未收藏时自动加入生词本
  useEffect(() => {
    if (!result || result === 'loading' || savedItem || saved) return
    api
      .settingsGet()
      .then((s) => {
        if (s.autoCollectWord) void add(false)
      })
      .catch(() => {})
  }, [result, savedItem, saved, add])

  const remove = async (): Promise<void> => {
    if (!savedItem) return
    await api.vocabRemove(savedItem.id)
    if (!aliveRef.current) return
    setRemoved(true)
    later(onClose, 1200)
  }

  const parts = useMemo(
    () => (result && result !== 'loading' ? partsOfSpeech(result.translation) : []),
    [result]
  )

  const copyTranslation = (): void => {
    if (!result || result === 'loading') return
    void navigator.clipboard.writeText(result.translation).then(() => {
      setCopied(true)
      later(() => setCopied(false), 1200)
    })
  }

  // 卡片高度随内容变化（释义、语境释义加载后变高）：每次渲染后量一次，变了才更新
  const [cardHeight, setCardHeight] = useState(0)
  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight ?? 0
    if (h !== cardHeight) setCardHeight(h)
  })
  // 默认放在词下方；下方放不下（字幕在画面底部时）翻到词上方，不盖住正在看的字幕
  const below = rect.bottom + 8
  const top =
    below + cardHeight <= window.innerHeight - 8 ? below : Math.max(8, rect.top - 8 - cardHeight)
  const left = Math.min(Math.max(8, rect.left), window.innerWidth - 360)
  const ready = result && result !== 'loading' ? result : null

  return (
    <div
      ref={ref}
      className="translate-popup ui-v2 fixed z-[100] flex w-[340px] flex-col gap-2 rounded-lg border border-line bg-glass p-3 text-fg shadow-[0_12px_32px_rgba(0,0,0,0.35)]"
      style={{ top, left }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
    >
      <div className="flex items-center gap-1.5">
        <div className="popup-word text-[22px] leading-tight font-semibold break-all">{text}</div>
        {ready?.phonetic && <div className="popup-phonetic shrink-0 text-[13px] text-fg-3">[{ready.phonetic}]</div>}
        <IconButton label="发音" onClick={() => speakWord(text)}>
          <Volume2 />
        </IconButton>
        <IconButton label="关闭" className="ml-auto" onClick={onClose}>
          <X />
        </IconButton>
      </div>
      {ready && (
        <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
          {tier && (
            <span className="rounded-xs bg-brand-soft px-1.5 py-px font-medium text-brand-text">{tier}</span>
          )}
          {parts.map((p) => (
            <span key={p} className="rounded-xs bg-hover-2 px-1.5 py-px text-fg-2">
              {p}
            </span>
          ))}
          {occurrences !== undefined && occurrences >= 1 && (
            <span className="text-fg-3">本片出现 {occurrences} 次</span>
          )}
          <span className="popup-source text-fg-3">{SOURCE_LABEL[ready.source]}</span>
          {llmOn && sentence && !ctxTrans && (
            <button
              type="button"
              className="cursor-pointer text-brand-text hover:underline"
              title="结合整句语境，由 LLM 给出该词在此处的释义"
              onClick={askContext}
            >
              语境释义
            </button>
          )}
        </div>
      )}
      {result === 'loading' && <div className="popup-translation text-fg-2">翻译中…</div>}
      {result === null && <div className="popup-translation text-danger">翻译失败</div>}
      {ready && (
        <>
          <div className="popup-translation text-[14px] leading-relaxed whitespace-pre-wrap">{ready.translation}</div>
          {ctxTrans === 'loading' && (
            <div className="popup-context rounded-sm bg-hover px-2 py-1.5 text-[13px] text-fg-2">语境释义查询中…</div>
          )}
          {ctxTrans && ctxTrans !== 'loading' && (
            <div className="popup-context rounded-sm bg-hover px-2 py-1.5 text-[13px] leading-relaxed">
              语境：{ctxTrans}
            </div>
          )}
          <div className="mt-1 flex items-center gap-2">
            {saved || removed ? (
              <span className="popup-saved flex-1 text-[13px] text-brand-text">
                {saved ? '已收入生词本' : '已移出生词本'}
              </span>
            ) : savedItem ? (
              <button
                type="button"
                title="移出生词本"
                className={cn(BTN, 'flex-1 border border-danger bg-transparent text-danger hover:bg-danger-soft')}
                onClick={remove}
              >
                移出生词本
              </button>
            ) : (
              <button
                type="button"
                className={cn(BTN, 'flex-1 bg-brand text-white hover:opacity-90')}
                onClick={() => void add(true)}
              >
                收入生词本
              </button>
            )}
            <IconButton label="复制释义" onClick={copyTranslation}>
              {copied ? <Check /> : <Copy />}
            </IconButton>
          </div>
        </>
      )}
    </div>
  )
}
