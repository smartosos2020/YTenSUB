import { useSyncExternalStore } from 'react'
import { Lemmatizer, lemmatizeWith, normalizeWord } from '../../shared/lemma'
import { MASTERED_LEVEL, VocabItem } from '../../shared/types'

/**
 * 桌面 renderer 的词元化入口：规则本身（还原顺序、出错不抛）在 src/shared/lemma.ts，与手机端共用；
 * 这里只负责词形库的懒加载、词元缓存与 React 订阅，以及桌面生词高亮用的两个辅助函数。
 *
 * 词形库（wink-lemmatizer → wink-lexicon，约 3MB）单独成块、启动后异步加载，
 * 不拖慢首屏解析。加载完成前 lemmatize 退化为"小写原词"（不缓存），
 * 完成后版本号 +1，订阅了 useLemmaVersion 的组件重渲染、重算高亮。
 * 需要落库的地方（加入生词本）先 await loadLemmatizer()，保证存的是真词元。
 */
let impl: Lemmatizer | null = null
let loading: Promise<void> | null = null
let version = 0
const listeners = new Set<() => void>()
// 词元缓存：字幕高亮/生词表会对同一批词反复词元化
const cache = new Map<string, string>()
const CACHE_MAX = 20000

export function loadLemmatizer(): Promise<void> {
  loading ??= import('wink-lemmatizer')
    .then((m) => {
      const mod = m as unknown as Partial<Lemmatizer> & { default?: Lemmatizer }
      impl = mod.default ?? (mod as Lemmatizer)
      cache.clear()
      version++
      for (const l of [...listeners]) l()
    })
    .catch((e) => {
      loading = null // 允许下次重试；期间继续用小写原词兜底
      throw e
    })
  return loading
}

export function isLemmatizerReady(): boolean {
  return impl !== null
}

/** 订阅词形库就绪（返回取消函数） */
export function onLemmatizerReady(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const subscribe = (cb: () => void): (() => void) => onLemmatizerReady(cb)
const getVersion = (): number => version

/** 词形库加载完成时变化的版本号：放进 useMemo 依赖，让词元派生数据重算 */
export function useLemmaVersion(): number {
  return useSyncExternalStore(subscribe, getVersion, getVersion)
}

/** 词形库出错只记一次（出错结果同样进缓存，同一词不会反复报） */
function reportLemmaError(word: string, err: unknown): void {
  console.warn('[ytensub] lemmatize 失败', JSON.stringify(word), err)
}

/**
 * 词形还原（词元化）：running→run、ran→run、geese→goose、better→good。
 * 生词收藏统一存词元，字幕/脚本高亮也按词元匹配，不同形态互相关联。
 * 规则见 shared/lemma.ts 的 lemmatizeWith；词形库未就绪时退化为小写原词（不缓存），
 * 词形库出错同样按小写原词返回，不抛异常。
 */
export function lemmatize(word: string): string {
  const w = normalizeWord(word)
  if (!w) return w
  if (!impl) return w
  const hit = cache.get(w)
  if (hit !== undefined) return hit
  const lemma = lemmatizeWith(impl, w, reportLemmaError)
  if (cache.size >= CACHE_MAX) cache.clear()
  cache.set(w, lemma)
  return lemma
}

/** 生词列表 → 高亮用词元集合（已掌握的满级单词不再高亮） */
export function toKnownLemmas(list: VocabItem[]): Set<string> {
  return new Set(
    list.filter((v) => (v.reviewLevel ?? 0) < MASTERED_LEVEL).map((v) => lemmatize(v.text))
  )
}

/** 按词元在生词本里查已收藏词条（字幕点词判断"已添加"用） */
export function findSavedByLemma(list: VocabItem[], text: string): VocabItem | null {
  const lemma = lemmatize(text)
  return list.find((v) => lemmatize(v.text) === lemma) ?? null
}
