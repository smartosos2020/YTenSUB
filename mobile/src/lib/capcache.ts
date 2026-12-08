import AsyncStorage from '@react-native-async-storage/async-storage'
import { Cue } from '../../../src/shared/captions'

/**
 * 移动端字幕缓存（与桌面端 captions-cache 同思路）：
 * videoId → 解析好的英/中 cue + 标题；LRU 上限 100 部，命中即刷新最近观看锚点，淘汰最久未看的。
 *
 * 存储布局：每部视频一个键（单值小，避免旧版把 100 部字幕塞进一个 AsyncStorage 值导致
 * 读写放大和 CursorWindow 上限）；另有一个小索引 { videoId: touchedAt } 记录 LRU 顺序。
 * 所有索引的读-改-写都在同一串行队列里执行，命中刷新与写入不会互相覆盖。
 */
export interface CapCacheEntry {
  title: string
  en: Cue[]
  zh: Cue[] | null
  touchedAt: number
}

const LEGACY_KEY = 'ytensub:capcache'
const INDEX_KEY = 'ytensub:capcache-index-v2'
const ENTRY_PREFIX = 'ytensub:capcache-v2:'
export const CAPCACHE_MAX = 100

type CacheIndex = Record<string, number>

let queue: Promise<unknown> = Promise.resolve()

/** 串行执行（失败不阻塞后续任务） */
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task)
  queue = run.catch(() => {})
  return run
}

const entryKey = (videoId: string): string => ENTRY_PREFIX + videoId

let legacyCleared = false

async function readIndex(): Promise<CacheIndex> {
  if (!legacyCleared) {
    legacyCleared = true
    // 旧版整表缓存：可重建的数据，直接删掉（读取它本身就可能触发 CursorWindow 异常）
    await AsyncStorage.removeItem(LEGACY_KEY).catch(() => {})
  }
  try {
    const raw = await AsyncStorage.getItem(INDEX_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const index: CacheIndex = {}
    for (const [id, t] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof t === 'number' && Number.isFinite(t)) index[id] = t
    }
    return index
  } catch {
    return {}
  }
}

async function writeIndex(index: CacheIndex): Promise<void> {
  await AsyncStorage.setItem(INDEX_KEY, JSON.stringify(index))
}

function isEntry(v: unknown): v is CapCacheEntry {
  return !!v && typeof v === 'object' && Array.isArray((v as CapCacheEntry).en)
}

/** 命中返回条目并刷新 LRU 锚点；未命中/读取失败返回 null */
export async function capcacheGet(videoId: string): Promise<CapCacheEntry | null> {
  if (!videoId) return null
  let hit: CapCacheEntry | null = null
  try {
    const raw = await AsyncStorage.getItem(entryKey(videoId))
    const parsed: unknown = raw ? JSON.parse(raw) : null
    hit = isEntry(parsed) ? parsed : null
  } catch {
    hit = null
  }
  if (!hit) return null
  const now = Date.now()
  hit.touchedAt = now
  // 只更新小索引（串行），不重写整条字幕
  await serial(async () => {
    const index = await readIndex()
    index[videoId] = now
    await writeIndex(index)
  }).catch(() => {})
  return hit
}

export async function capcachePut(
  videoId: string,
  entry: { title: string; en: Cue[]; zh: Cue[] | null }
): Promise<void> {
  if (!videoId || entry.en.length === 0) return // 空字幕不缓存，留给下次重试
  const touchedAt = Date.now()
  await serial(async () => {
    const index = await readIndex()
    index[videoId] = touchedAt
    // LRU：超出上限按锚点淘汰最旧
    const ids = Object.keys(index)
    const evicted: string[] = []
    if (ids.length > CAPCACHE_MAX) {
      ids.sort((a, b) => index[a] - index[b])
      for (const id of ids.slice(0, ids.length - CAPCACHE_MAX)) {
        if (id === videoId) continue
        delete index[id]
        evicted.push(id)
      }
    }
    // 先写索引再写条目：中途崩溃最多留下一个“索引有、条目无”的空位（读取按未命中处理、之后会被淘汰），
    // 不会留下索引管不到、永远删不掉的孤儿条目
    await writeIndex(index)
    await AsyncStorage.setItem(entryKey(videoId), JSON.stringify({ ...entry, touchedAt }))
    await Promise.all(evicted.map((id) => AsyncStorage.removeItem(entryKey(id)).catch(() => {})))
  })
}

/** 测试用：重置串行队列与旧键清理标记 */
export function __resetCapcacheForTests(): void {
  queue = Promise.resolve()
  legacyCleared = false
}
