import AsyncStorage from '@react-native-async-storage/async-storage'
import * as FileSystem from 'expo-file-system/legacy'
import type { VocabVisualSource } from '../../../src/shared/vocab-visual'
import {
  MULBERRY_ATTRIBUTION,
  NOTO_ATTRIBUTION,
  mulberrySvgUrl,
  notoPngUrl,
  offlineVisualCandidates,
  parseWikipediaImage,
  parseWikipediaPage,
  parseZhVariant,
  wikipediaEligible,
  wikipediaImageInfoUrl,
  wikipediaPageUrl,
  wikipediaTitleMatches,
  zhVariantUrl
} from '../../../src/shared/vocab-visual-match'
import { VocabItem } from './storage'

export interface MobileVocabVisual {
  source: VocabVisualSource
  id: string
  uri?: string
  /** 图片是 SVG（Mulberry 符号）：RN 的 Image 不能显示，要用 react-native-svg 渲染 */
  svg?: boolean
  emoji?: string
  alt: string
  creator?: string
  license?: string
  sourceUrl?: string
}

interface StoredVisual extends MobileVocabVisual {
  fileName?: string
  bytes?: number
}

interface CacheEntry {
  visual?: StoredVisual
  /** 用户点过“换一张”的图（source:id），本轮不再选 */
  rejected?: string[]
  /** 无图记录：此时间之前不再查找 */
  retryAt?: number
  touchedAt: number
}

/**
 * v3 = 图标 + 维基百科（按中文释义核对，规则与桌面端共用 src/shared/vocab-visual-match.ts）。
 * 旧缓存第一次读取时删掉图片文件和清单：v1 是照片库关键词搜索，v2 的人工 emoji 表没核对释义。
 */
const MANIFEST_KEY = 'ytensub:vocab-visual-cache-v3'
const OLD_MANIFEST_KEYS = ['ytensub:vocab-visual-cache-v1', 'ytensub:vocab-visual-cache-v2']
const CACHE_DIR = `${FileSystem.cacheDirectory ?? ''}vocab-visuals/`
const CACHE_LIMIT = 10 * 1024 * 1024
const CACHE_ENTRY_LIMIT = 5000
const CACHE_KEY_VERSION = 4
/** 确实没有可用图片：7 天内不再查找 */
const NEGATIVE_CACHE_MS = 7 * 86_400_000
/** 请求失败（超时 / 断网 / 非 2xx）：只冷却半小时，之后重新查找 */
const FAILURE_RETRY_MS = 30 * 60_000
/** 图片上限：Content-Length 超过即放弃（下载中途超过也立即取消） */
const MAX_IMAGE_BYTES = 1024 * 1024
const SEARCH_TIMEOUT_MS = 10_000
const DOWNLOAD_TIMEOUT_MS = 15_000
/** 命中缓存只刷新 touchedAt：合并成一次延迟写，避免每次命中都重写最多 5000 条的清单 */
const TOUCH_SAVE_DELAY_MS = 5_000
/** Wikimedia 对 okhttp 默认 UA 一律 403（T400119）：查询与下载都带上明确的 UA */
const USER_AGENT = 'YTenSUB/0.1 (vocabulary visual aid)'

let manifestPromise: Promise<Record<string, CacheEntry>> | null = null

function hash(text: string): string {
  let value = 2166136261
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i)
    value = Math.imul(value, 16777619)
  }
  return (value >>> 0).toString(16).padStart(8, '0')
}

/** 选图只看单词与释义：同一个词出现在不同例句里共用一张图 */
function keyFor(item: Pick<VocabItem, 'text' | 'translation'>): string {
  return hash(`${CACHE_KEY_VERSION}|${item.text.trim().toLowerCase()}|${item.translation.trim()}`)
}

function sourceKey(v: Pick<MobileVocabVisual, 'source' | 'id'>): string {
  return `${v.source}:${v.id}`
}

function parseManifest(raw: string | null): Record<string, unknown> {
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** 删掉旧版缓存：图片文件 + 清单（v1 条目自带 fileName，v2 的在 visual 里） */
async function dropOldManifests(): Promise<void> {
  for (const key of OLD_MANIFEST_KEYS) {
    const old = parseManifest(await AsyncStorage.getItem(key))
    for (const raw of Object.values(old)) {
      const entry = raw as { fileName?: unknown; visual?: { fileName?: unknown } } | null
      const fileName = entry?.fileName ?? entry?.visual?.fileName
      if (typeof fileName === 'string' && CACHE_DIR) {
        await FileSystem.deleteAsync(`${CACHE_DIR}${fileName}`, { idempotent: true }).catch(() => {})
      }
    }
    await AsyncStorage.removeItem(key)
  }
}

async function loadManifest(): Promise<Record<string, CacheEntry>> {
  if (!manifestPromise) {
    const pending = AsyncStorage.getItem(MANIFEST_KEY).then(async (raw) => {
      if (raw === null) await dropOldManifests().catch(() => {})
      return parseManifest(raw) as Record<string, CacheEntry>
    })
    manifestPromise = pending
    // 读取失败不能把失败的 Promise 缓存一整个会话：清掉，下次调用重试
    pending.catch(() => {
      if (manifestPromise === pending) manifestPromise = null
    })
  }
  return manifestPromise
}

let saveChain: Promise<void> = Promise.resolve()
let touchTimer: ReturnType<typeof setTimeout> | null = null

/** 立即保存（内容有变化时）；串行执行，取消尚未执行的延迟保存 */
function saveManifest(manifest: Record<string, CacheEntry>): Promise<void> {
  if (touchTimer) {
    clearTimeout(touchTimer)
    touchTimer = null
  }
  const run = saveChain.then(() => AsyncStorage.setItem(MANIFEST_KEY, JSON.stringify(manifest)))
  saveChain = run.catch(() => {})
  return run
}

/** 仅测试用：清空模块级状态（清单缓存、保存队列、延迟保存） */
export function __resetVocabVisualForTests(): void {
  manifestPromise = null
  saveChain = Promise.resolve()
  if (touchTimer) clearTimeout(touchTimer)
  touchTimer = null
}

/** 只是刷新 touchedAt：延迟合并保存（丢了也只影响 LRU 顺序） */
function scheduleTouchSave(manifest: Record<string, CacheEntry>): void {
  if (touchTimer) return
  touchTimer = setTimeout(() => {
    touchTimer = null
    void saveManifest(manifest).catch(() => {})
  }, TOUCH_SAVE_DELAY_MS)
}

/** 带超时的 JSON 请求（超时覆盖发起请求与读取正文；OkHttp 默认无读超时） */
async function fetchJson<T>(url: string, timeoutMs = SEARCH_TIMEOUT_MS): Promise<{ ok: boolean; body: T | null }> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error('timeout'))
    }, timeoutMs)
  })
  try {
    return await Promise.race([
      (async () => {
        const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: controller.signal })
        if (!response.ok) return { ok: false, body: null }
        return { ok: true, body: (await response.json()) as T }
      })(),
      deadline
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function removeFile(visual: StoredVisual | undefined): Promise<void> {
  if (!visual?.fileName || !CACHE_DIR) return
  await FileSystem.deleteAsync(`${CACHE_DIR}${visual.fileName}`, { idempotent: true }).catch(() => {})
}

async function enforceLimit(manifest: Record<string, CacheEntry>): Promise<void> {
  let total = Object.values(manifest).reduce((sum, entry) => sum + (entry.visual?.bytes ?? 0), 0)
  const oldest = Object.entries(manifest).sort(([, a], [, b]) => a.touchedAt - b.touchedAt)
  for (const [key, entry] of oldest) {
    if (total <= CACHE_LIMIT && Object.keys(manifest).length <= CACHE_ENTRY_LIMIT) break
    if (entry.visual?.bytes) {
      total -= entry.visual.bytes
      await removeFile(entry.visual)
    }
    delete manifest[key]
  }
}

async function download(
  url: string,
  key: string,
  allowSvg: boolean
): Promise<{ uri: string; fileName: string; bytes: number } | null> {
  if (!CACHE_DIR) return null
  try {
    await FileSystem.makeDirectoryAsync(CACHE_DIR, { intermediates: true })
    const fileName = `${key}-${hash(url)}.img`
    const uri = `${CACHE_DIR}${fileName}`
    await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {})
    // 可取消的下载：响应头里的 Content-Length（首个进度回调即带上）超过 1MB 立即取消；
    // 没有 Content-Length 时按已写入字节数兜底；整体 15s 超时
    let tooLarge = false
    const task = FileSystem.createDownloadResumable(url, uri, { headers: { 'User-Agent': USER_AGENT } }, (progress) => {
      if (tooLarge) return
      if (progress.totalBytesExpectedToWrite > MAX_IMAGE_BYTES || progress.totalBytesWritten > MAX_IMAGE_BYTES) {
        tooLarge = true
        void task.cancelAsync().catch(() => {})
      }
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => {
        void task.cancelAsync().catch(() => {})
        resolve(undefined)
      }, DOWNLOAD_TIMEOUT_MS)
    })
    const result = await Promise.race([task.downloadAsync().catch(() => undefined), timeout]).finally(() => {
      if (timer !== undefined) clearTimeout(timer)
    })
    if (!result || tooLarge || result.status < 200 || result.status >= 300) {
      await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {})
      return null
    }
    const mime = String(result.mimeType || result.headers['content-type'] || '')
      .split(';')[0]
      .trim()
      .toLowerCase()
    const allowed = ['image/jpeg', 'image/png', 'image/webp'].includes(mime) || (allowSvg && mime === 'image/svg+xml')
    if (!allowed) {
      await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {})
      return null
    }
    const info = await FileSystem.getInfoAsync(uri)
    const bytes = info.exists && typeof info.size === 'number' ? info.size : 0
    if (bytes <= 0 || bytes > MAX_IMAGE_BYTES) {
      await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {})
      return null
    }
    return { uri, fileName, bytes }
  } catch {
    return null
  }
}

type Candidate = MobileVocabVisual & { imageUrl: string }

/**
 * 维基百科词条首图：词条的中文名（转简体后）要和卡片释义对得上才用。
 * 返回 undefined = 确实没有；null = 请求失败（稍后重试）。
 */
async function wikipediaCandidate(item: Pick<VocabItem, 'text' | 'translation'>): Promise<Candidate | null | undefined> {
  try {
    const pageRes = await fetchJson<unknown>(wikipediaPageUrl(item.text))
    if (!pageRes.ok) return null
    const page = parseWikipediaPage(pageRes.body)
    if (!page) return undefined
    let zhTitle = page.zhTitle
    let variantFailed = false
    try {
      const variantRes = await fetchJson<unknown>(zhVariantUrl(page.zhTitle))
      if (variantRes.ok) zhTitle = parseZhVariant(variantRes.body, page.zhTitle)
      else variantFailed = true
    } catch {
      variantFailed = true
    }
    if (!wikipediaTitleMatches(zhTitle, item.translation)) return variantFailed ? null : undefined
    const infoRes = await fetchJson<unknown>(wikipediaImageInfoUrl(page.imageFile))
    if (!infoRes.ok) return null
    const image = parseWikipediaImage(infoRes.body)
    if (!image) return undefined
    return {
      source: 'wikipedia',
      id: String(page.pageId),
      alt: zhTitle,
      creator: image.creator,
      license: image.license,
      sourceUrl: image.sourceUrl,
      imageUrl: image.imageUrl
    }
  } catch {
    return null
  }
}

function publicResult(visual: StoredVisual): MobileVocabVisual {
  return {
    source: visual.source,
    id: visual.id,
    uri: visual.uri,
    svg: visual.svg,
    emoji: visual.emoji,
    alt: visual.alt,
    creator: visual.creator,
    license: visual.license,
    sourceUrl: visual.sourceUrl
  }
}

function toStored(candidate: Candidate, file: { uri: string; fileName: string; bytes: number } | null): StoredVisual {
  const visual: Partial<Candidate> = { ...candidate }
  delete visual.imageUrl
  return file ? { ...(visual as StoredVisual), uri: file.uri, fileName: file.fileName, bytes: file.bytes } : (visual as StoredVisual)
}

/** 图片缓存不进入生词 AsyncStorage；缓存目录可被系统回收，丢失后会自动重建。 */
export async function vocabVisualGet(
  item: Pick<VocabItem, 'text' | 'translation' | 'sentence'>,
  refresh = false
): Promise<MobileVocabVisual | null> {
  const manifest = await loadManifest()
  const key = keyFor(item)
  const entry: CacheEntry = manifest[key] ?? { touchedAt: Date.now() }
  const visual = entry.visual
  if (visual && !refresh) {
    if (visual.fileName) {
      const info = await FileSystem.getInfoAsync(`${CACHE_DIR}${visual.fileName}`).catch(() => null)
      if (info?.exists) {
        entry.touchedAt = Date.now()
        visual.uri = `${CACHE_DIR}${visual.fileName}`
        scheduleTouchSave(manifest)
        return publicResult(visual)
      }
      delete entry.visual
    } else if (visual.emoji) {
      entry.touchedAt = Date.now()
      scheduleTouchSave(manifest)
      return publicResult(visual)
    }
  } else if (!visual && !refresh && entry.retryAt && entry.retryAt > Date.now()) {
    return null
  }

  if (refresh && entry.visual) {
    entry.rejected = [...new Set([...(entry.rejected ?? []), sourceKey(entry.visual)])]
    await removeFile(entry.visual)
    delete entry.visual
  }
  delete entry.retryAt
  const rejected = new Set(entry.rejected ?? [])

  const commit = async (stored: StoredVisual): Promise<MobileVocabVisual> => {
    entry.visual = stored
    entry.touchedAt = Date.now()
    manifest[key] = entry
    await enforceLimit(manifest)
    await saveManifest(manifest)
    return publicResult(stored)
  }

  let failed = false
  for (const c of offlineVisualCandidates(item.text, item.translation)) {
    if (rejected.has(sourceKey(c))) continue
    if (c.source === 'noto') {
      const candidate: Candidate = {
        source: 'noto', id: c.id, alt: c.alt, emoji: c.emoji,
        creator: NOTO_ATTRIBUTION.creator, license: NOTO_ATTRIBUTION.license, sourceUrl: NOTO_ATTRIBUTION.sourceUrl,
        imageUrl: notoPngUrl(c.id)
      }
      // 下载失败时仍返回 Unicode Emoji，不让图标下载拖累复习
      return commit(toStored(candidate, await download(candidate.imageUrl, key, false)))
    }
    const candidate: Candidate = {
      source: 'mulberry', id: c.id, alt: c.alt, svg: true,
      creator: MULBERRY_ATTRIBUTION.creator, license: MULBERRY_ATTRIBUTION.license, sourceUrl: MULBERRY_ATTRIBUTION.sourceUrl,
      imageUrl: mulberrySvgUrl(c.id)
    }
    const file = await download(candidate.imageUrl, key, true)
    if (file) return commit(toStored(candidate, file))
    failed = true
  }

  if (wikipediaEligible(item.translation)) {
    const wiki = await wikipediaCandidate(item)
    if (wiki === null) failed = true
    else if (wiki && !rejected.has(sourceKey(wiki))) {
      const file = await download(wiki.imageUrl, key, false)
      if (file) return commit(toStored(wiki, file))
      failed = true
    }
  }

  // 换图把候选都换过一轮：下次换图从头开始
  if (refresh && !failed) delete entry.rejected
  entry.retryAt = Date.now() + (failed ? FAILURE_RETRY_MS : NEGATIVE_CACHE_MS)
  entry.touchedAt = Date.now()
  manifest[key] = entry
  await enforceLimit(manifest)
  await saveManifest(manifest)
  return null
}
