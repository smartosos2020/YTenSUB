import { lemmatize, onLemmatizerReady, useLemmaVersion } from '../lemma'
import { cleanWord } from '../../../shared/lemma'
import { memo, useEffect, useRef, type JSX } from 'react'
import { cn } from '../lib/utils'

interface Token {
  /** 原始片段（含首尾标点或空白） */
  part: string
  /** 清洗后的单词；空白/纯标点为 null */
  word: string | null
  lemma: string
  /** 单词在 part 中的结束位置（释义标注插在这里） */
  wordEnd: number
}

// 分词 + 词元化缓存：同一句字幕在生词变化、换句高亮时不再重复 split/lemmatize
const tokenCache = new Map<string, Token[]>()
const TOKEN_CACHE_MAX = 4000

/** 把一句文本切成单词/空白片段并附带词元（按文本缓存） */
export function tokenizeWords(text: string): Token[] {
  const hit = tokenCache.get(text)
  if (hit) return hit
  const tokens = text.split(/(\s+)/).map((part): Token => {
    if (/^\s*$/.test(part)) return { part, word: null, lemma: '', wordEnd: 0 }
    const word = cleanWord(part)
    if (!word) return { part, word: null, lemma: '', wordEnd: 0 }
    return { part, word, lemma: lemmatize(word), wordEnd: part.indexOf(word) + word.length }
  })
  if (tokenCache.size >= TOKEN_CACHE_MAX) tokenCache.clear()
  tokenCache.set(text, tokens)
  return tokens
}

// 词形库延迟加载完成：之前缓存的是"小写原词"兜底结果，整体作废
onLemmatizerReady(() => tokenCache.clear())

interface Props {
  text: string
  sentence?: string
  /** 已加入生词本的单词词元（小写），命中时用主题色高亮 */
  knownWords?: ReadonlySet<string>
  savedTranslations?: ReadonlyMap<string, string>
  onWord: (word: string, rect: DOMRect, sentence: string) => void
  /** 悬停取词：悬停 300ms 后触发（扫过不触发） */
  onWordHover?: (word: string, rect: DOMRect, sentence: string) => void
}

/** 把一句文本渲染成可点击的单词序列，空格和纯标点原样保留 */
function WordSpans({ text, sentence, knownWords, savedTranslations, onWord, onWordHover }: Props): JSX.Element {
  // 悬停防抖：同一单词停留 300ms 才触发，移到别处即取消
  const hoverTimerRef = useRef<number | null>(null)
  const cancelHover = (): void => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
  }
  useEffect(() => cancelHover, [])
  // 词形库就绪时自身重渲染（memo 比较器看不到词元变化）
  useLemmaVersion()

  return (
    <>
      {tokenizeWords(text).map(({ part, word, lemma, wordEnd }, i) => {
        if (!word) return <span key={i}>{part}</span>
        const known = knownWords?.has(lemma) ?? false
        const translation = savedTranslations?.get(lemma)
        return (
          <span
            key={i}
            className={cn(
              'word cursor-pointer rounded-sm px-px hover:bg-brand-soft',
              known && 'known underline decoration-brand decoration-dashed underline-offset-4'
            )}
            onClick={(e) => {
              e.stopPropagation()
              cancelHover()
              onWord(word, e.currentTarget.getBoundingClientRect(), sentence ?? text)
            }}
            onMouseEnter={
              onWordHover
                ? (e) => {
                    cancelHover()
                    const el = e.currentTarget
                    const rect = el.getBoundingClientRect()
                    hoverTimerRef.current = window.setTimeout(() => {
                      if (!el.isConnected) return // 词已卸载（字幕滚动走）不再弹翻译
                      onWordHover(word, rect, sentence ?? text)
                    }, 300)
                  }
                : undefined
            }
            onMouseLeave={onWordHover ? cancelHover : undefined}
          >
            {part.slice(0, wordEnd)}
            {translation && <span className="word-gloss text-[0.8em] text-gloss">[{translation}]</span>}
            {part.slice(wordEnd)}
          </span>
        )
      })}
    </>
  )
}

/**
 * 生词集合/释义表换了引用时，只比较本句出现的词元：
 * 加一个生词只会让包含该词的字幕行重渲染，其余行跳过。
 */
function sameMarks(prev: Props, next: Props): boolean {
  if (prev.knownWords === next.knownWords && prev.savedTranslations === next.savedTranslations) return true
  for (const t of tokenizeWords(next.text)) {
    if (!t.word) continue
    if ((prev.knownWords?.has(t.lemma) ?? false) !== (next.knownWords?.has(t.lemma) ?? false)) return false
    if (prev.savedTranslations?.get(t.lemma) !== next.savedTranslations?.get(t.lemma)) return false
  }
  return true
}

export default memo(
  WordSpans,
  (prev, next) =>
    prev.text === next.text &&
    prev.sentence === next.sentence &&
    prev.onWord === next.onWord &&
    prev.onWordHover === next.onWordHover &&
    sameMarks(prev, next)
)
