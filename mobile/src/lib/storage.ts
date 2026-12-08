import {
  addTombstone,
  mergeShadowing,
  mergeVocab,
  mergeVocabWithTombstones,
  normalizeTombstones,
  VocabTombstone
} from '../../../src/shared/sync-merge'
import { DocSpec, isStorageReadError, readDoc, StorageReadError, writeDoc } from './docstore'

export { mergeVocab, isStorageReadError, StorageReadError }
export type { VocabTombstone }

/** 生词条目（与桌面端 VocabItem 对齐，便于将来互通导入） */
export interface VocabItem {
  id: string
  text: string
  translation: string
  phonetic?: string
  videoId: string
  videoTitle: string
  timestamp: number
  sentence: string
  addedAt: number
  /** 复习等级（REVIEW_INTERVALS_MS 下标）；undefined = 从未复习 */
  reviewLevel?: number
  /** 下次到期时间戳 */
  reviewDue?: number
}

/** 复习间隔：等级 0~5 对应 10分钟/1天/3天/7天/15天/30天；满 5 级视为已掌握 */
export const REVIEW_INTERVALS_MS = [
  10 * 60_000,
  86_400_000,
  3 * 86_400_000,
  7 * 86_400_000,
  15 * 86_400_000,
  30 * 86_400_000
]
export const MASTERED_LEVEL = 5

/** 按存储键串行化异步读写，防止并发 read-modify-write 互相覆盖丢更新 */
const keyQueues = new Map<string, Promise<void>>()

function serialized<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = keyQueues.get(key) ?? Promise.resolve()
  const result = previous.then(task, task)
  const tail = result.then(
    () => {
      if (keyQueues.get(key) === tail) keyQueues.delete(key)
    },
    () => {
      if (keyQueues.get(key) === tail) keyQueues.delete(key)
    }
  )
  keyQueues.set(key, tail)
  return result
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** 本地写入的生词必有这些字段；不符即视为损坏（宁可中止，不丢数据） */
function isLocalVocabItem(v: unknown): v is VocabItem {
  return isObj(v) && typeof v.id === 'string' && typeof v.text === 'string' && finite(v.addedAt)
}

// ---------- 生词本（含删除墓碑，同一文件原子写入） ----------

const KEY = 'ytensub:vocab'

interface VocabDoc {
  items: VocabItem[]
  tombstones: VocabTombstone[]
}

const VOCAB_DOC: DocSpec<VocabDoc> = {
  name: 'vocab',
  legacyKey: KEY,
  empty: () => ({ items: [], tombstones: [] }),
  parse: (value) => {
    // 旧格式：AsyncStorage 里是纯数组
    if (Array.isArray(value)) return value.every(isLocalVocabItem) ? { items: value, tombstones: [] } : null
    if (!isObj(value) || !Array.isArray(value.items) || !value.items.every(isLocalVocabItem)) return null
    return { items: value.items, tombstones: normalizeTombstones(value.tombstones) }
  },
  serialize: (doc) => ({ version: 2, items: doc.items, tombstones: doc.tombstones })
}

async function readVocabDoc(): Promise<VocabDoc> {
  return readDoc(VOCAB_DOC)
}

async function saveVocabDoc(doc: VocabDoc): Promise<void> {
  await writeDoc(VOCAB_DOC, doc)
}

function sortVocab(list: VocabItem[]): VocabItem[] {
  return [...list].sort((a, b) => b.addedAt - a.addedAt)
}

/** 复习结算：写入新等级并按间隔表算出下次到期时间 */
export async function vocabReview(id: string, level: number): Promise<void> {
  return serialized(KEY, async () => {
    const doc = await readVocabDoc()
    const item = doc.items.find((v) => v.id === id)
    if (!item) return
    const lv = Math.max(0, Math.min(REVIEW_INTERVALS_MS.length - 1, level))
    item.reviewLevel = lv
    item.reviewDue = Date.now() + REVIEW_INTERVALS_MS[lv]
    await saveVocabDoc(doc)
  })
}

/** 读取整个生词本（新收藏在前）；读取失败抛 StorageReadError */
export async function vocabList(): Promise<VocabItem[]> {
  return serialized(KEY, async () => sortVocab((await readVocabDoc()).items))
}

/** 同一快照里的生词 + 删除墓碑（推送到电脑用） */
export async function vocabSnapshot(): Promise<{ vocab: VocabItem[]; tombstones: VocabTombstone[] }> {
  return serialized(KEY, async () => {
    const doc = await readVocabDoc()
    return { vocab: sortVocab(doc.items), tombstones: doc.tombstones }
  })
}

/** 收藏生词（统一存词元；同词再次添加=更新翻译与来源、刷新时间） */
export async function vocabAdd(item: Omit<VocabItem, 'id' | 'addedAt'>): Promise<void> {
  return serialized(KEY, async () => {
    const doc = await readVocabDoc()
    const list = doc.items
    const key = item.text.trim().toLowerCase()
    const idx = list.findIndex((v) => v.text.trim().toLowerCase() === key)
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...item, addedAt: Date.now() }
    } else {
      list.push({ ...item, id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, addedAt: Date.now() })
    }
    await saveVocabDoc(doc)
  })
}

/** 删除生词并记录墓碑：同步时让电脑端也删掉（之后重新收藏的同词不受影响） */
export async function vocabRemove(id: string): Promise<void> {
  return serialized(KEY, async () => {
    const doc = await readVocabDoc()
    const removed = doc.items.find((v) => v.id === id)
    if (!removed) return
    await saveVocabDoc({
      items: doc.items.filter((v) => v.id !== id),
      // 墓碑时间不早于该词的 addedAt（防止时钟回拨导致墓碑无效）
      tombstones: addTombstone(doc.tombstones, removed.text, Math.max(Date.now(), removed.addedAt))
    })
  })
}

/** 覆盖式写入整个生词本（测试/明确全量替换用；保留已有墓碑） */
export async function vocabReplaceAll(list: VocabItem[]): Promise<void> {
  return serialized(KEY, async () => {
    let tombstones: VocabTombstone[] = []
    try {
      tombstones = (await readVocabDoc()).tombstones
    } catch {
      /* 明确的全量替换：旧数据读不出来也允许覆盖 */
    }
    await saveVocabDoc({ items: list, tombstones })
  })
}

/**
 * 原子合并远端生词本：读取当前快照、合并（含双方墓碑）并写回在同一串行任务内完成，
 * 避免覆盖期间新增/复习的生词。本地读取失败时抛错，不写入。
 */
export async function vocabMergeRemote(
  incoming: VocabItem[],
  incomingTombstones: VocabTombstone[] = []
): Promise<VocabItem[]> {
  return serialized(KEY, async () => {
    const local = await readVocabDoc()
    const merged = mergeVocabWithTombstones(local.items, incoming, local.tombstones, incomingTombstones)
    await saveVocabDoc({ items: merged.vocab, tombstones: merged.tombstones })
    return merged.vocab
  })
}

/** 兼容旧调用：无墓碑的合并 */
export async function vocabMerge(incoming: VocabItem[]): Promise<VocabItem[]> {
  return vocabMergeRemote(incoming, [])
}

// ---------- 跟读脚本（桌面端生成，同步过来） ----------

export interface ShadowingItem {
  start: number
  dur: number
  text: string
  zh?: string
  scene?: number
}

export interface ShadowingScript {
  videoId: string
  title: string
  generatedAt: number
  generatedBy?: 'llm' | 'rules' | 'raw'
  items: ShadowingItem[]
}

const SHADOWING_KEY = 'ytensub:shadowing'

function isLocalScript(v: unknown): v is ShadowingScript {
  return isObj(v) && typeof v.videoId === 'string' && Array.isArray(v.items)
}

/** 存储格式沿用旧版：{ [videoId]: script } */
const SHADOWING_DOC: DocSpec<ShadowingScript[]> = {
  name: 'shadowing',
  legacyKey: SHADOWING_KEY,
  empty: () => [],
  parse: (value) => {
    if (!isObj(value)) return null
    const scripts = Object.values(value)
    return scripts.every(isLocalScript) ? scripts : null
  },
  serialize: (scripts) => Object.fromEntries(scripts.map((script) => [script.videoId, script]))
}

export async function shadowingList(): Promise<ShadowingScript[]> {
  return serialized(SHADOWING_KEY, () => readDoc(SHADOWING_DOC))
}

/** 跟读脚本合并：按 videoId，generatedAt 新者胜；返回合并后的数量 */
export async function shadowingMerge(incoming: ShadowingScript[]): Promise<number> {
  return serialized(SHADOWING_KEY, async () => {
    const local = await readDoc(SHADOWING_DOC)
    const merged = mergeShadowing(local, incoming)
    await writeDoc(SHADOWING_DOC, merged)
    return merged.length
  })
}

// ---------- 收藏视频 ----------

export interface FavoriteItem {
  videoId: string
  title: string
  channel: string
  addedAt: number
}

const FAV_KEY = 'ytensub:favorites'

const FAV_DOC: DocSpec<FavoriteItem[]> = {
  name: 'favorites',
  legacyKey: FAV_KEY,
  empty: () => [],
  parse: (value) =>
    Array.isArray(value) && value.every((f) => isObj(f) && typeof f.videoId === 'string')
      ? (value as FavoriteItem[])
      : null
}

async function readFavs(): Promise<FavoriteItem[]> {
  const arr = await readDoc(FAV_DOC)
  return [...arr].sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0))
}

/** 读取收藏列表（新收藏在前）；读取失败抛 StorageReadError */
export async function favList(): Promise<FavoriteItem[]> {
  return serialized(FAV_KEY, readFavs)
}

/** 收藏变更监听（观看页星标、收藏页列表据此刷新） */
const favListeners = new Set<() => void>()

export function onFavoritesChanged(listener: () => void): () => void {
  favListeners.add(listener)
  return () => {
    favListeners.delete(listener)
  }
}

function emitFavChanged(): void {
  for (const listener of [...favListeners]) listener()
}

/** 收藏/取消收藏切换；返回切换后是否已收藏。读取失败时抛错且不写入 */
export async function favToggle(item: { videoId: string; title: string; channel: string }): Promise<boolean> {
  const result = await serialized(FAV_KEY, async () => {
    const list = await readFavs()
    const exists = list.some((f) => f.videoId === item.videoId)
    const next = exists
      ? list.filter((f) => f.videoId !== item.videoId)
      : [{ ...item, addedAt: Date.now() }, ...list]
    await writeDoc(FAV_DOC, next)
    return !exists
  })
  emitFavChanged()
  return result
}

/** 取消收藏（收藏页长按）；不存在时什么都不写。读取失败时抛错且不写入 */
export async function favRemove(videoId: string): Promise<void> {
  const removed = await serialized(FAV_KEY, async () => {
    const list = await readFavs()
    const next = list.filter((f) => f.videoId !== videoId)
    if (next.length === list.length) return false
    await writeDoc(FAV_DOC, next)
    return true
  })
  if (removed) emitFavChanged()
}

/** 存储错误的用户提示文案 */
export function storageErrorMessage(e: unknown, action: string): string {
  if (isStorageReadError(e)) {
    return `${action}失败：本地数据读取异常，为保护已有数据已暂停写入${e.reason === 'corrupt' ? '（原始内容已备份）' : '，请重启 App 后重试'}`
  }
  return `${action}失败：${e instanceof Error ? e.message : String(e)}`
}
