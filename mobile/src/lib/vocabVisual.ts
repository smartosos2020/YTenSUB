import AsyncStorage from '@react-native-async-storage/async-storage'
import * as FileSystem from 'expo-file-system/legacy'
import { VocabItem } from './storage'

export interface MobileVocabVisual {
  source: 'noto' | 'openverse' | 'wikimedia'
  id: string
  uri?: string
  emoji?: string
  alt: string
  creator?: string
  license?: string
  sourceUrl?: string
}

interface CacheEntry extends MobileVocabVisual {
  fileName?: string
  bytes?: number
  touchedAt: number
  rejected?: string[]
  /** 无图记录：此时间之前不再搜索。旧版本的 failedUntil 把网络失败也记了 7 天，已不再读取 */
  retryAt?: number
}

const MANIFEST_KEY = 'ytensub:vocab-visual-cache-v1'
const CACHE_DIR = `${FileSystem.cacheDirectory ?? ''}vocab-visuals/`
const CACHE_LIMIT = 10 * 1024 * 1024
const CACHE_ENTRY_LIMIT = 5000
const CACHE_KEY_VERSION = 2
/** 两个来源都确实没有可用图片：7 天内不再搜索 */
const NEGATIVE_CACHE_MS = 7 * 86_400_000
/** 搜索请求失败（超时 / 断网 / 非 2xx）：只冷却半小时，之后重新搜索 */
const FAILURE_RETRY_MS = 30 * 60_000
/** 图片上限：Content-Length 超过即放弃（下载中途超过也立即取消） */
const MAX_IMAGE_BYTES = 1024 * 1024
const SEARCH_TIMEOUT_MS = 10_000
/** Openverse 匿名搜索未命中其缓存时通常要 15s 左右才返回 */
const OPENVERSE_TIMEOUT_MS = 20_000
const DOWNLOAD_TIMEOUT_MS = 15_000
/** 命中缓存只刷新 touchedAt：合并成一次延迟写，避免每次命中都重写最多 5000 条的清单 */
const TOUCH_SAVE_DELAY_MS = 5_000
/** Wikimedia 对 okhttp 默认 UA 一律 403（T400119）：搜索与下载都带上明确的 UA */
const USER_AGENT = 'YTenSUB/0.1 (vocabulary visual aid)'

/** 移动端只内置含义较稳定、命中率高的常见概念；其余走开放图片搜索。 */
const EMOJI: Record<string, string> = {
  apple: '🍎', banana: '🍌', lemon: '🍋', grape: '🍇', watermelon: '🍉', strawberry: '🍓',
  pineapple: '🍍', bread: '🍞', cheese: '🧀', egg: '🥚', pizza: '🍕', coffee: '☕', tea: '🍵',
  dog: '🐕', cat: '🐈', rabbit: '🐇', panda: '🐼', lion: '🦁', tiger: '🐅', horse: '🐎',
  elephant: '🐘', giraffe: '🦒', dolphin: '🐬', shark: '🦈', butterfly: '🦋', spider: '🕷️',
  sun: '☀️', moon: '🌙', cloud: '☁️', rain: '🌧️', snow: '❄️', tree: '🌳', flower: '🌸',
  mountain: '⛰️', ocean: '🌊', house: '🏠', school: '🏫', hospital: '🏥', factory: '🏭',
  car: '🚗', bus: '🚌', train: '🚆', airplane: '✈️', bicycle: '🚲', ship: '🚢',
  phone: '📱', computer: '💻', camera: '📷', television: '📺', book: '📖', pencil: '✏️',
  clock: '🕐', calendar: '📅', football: '⚽', basketball: '🏀', guitar: '🎸', piano: '🎹',
  doctor: '🧑‍⚕️', teacher: '🧑‍🏫', farmer: '🧑‍🌾', baby: '👶', family: '👪',
  eye: '👁️', ear: '👂', nose: '👃', brain: '🧠'
}

const UNSAFE = /\b(?:porn|porno|nude|nudity|naked|sex|sexual|blow\s*job|fetish|erotic|xxx)\b/i
let manifestPromise: Promise<Record<string, CacheEntry>> | null = null

function hash(text: string): string {
  let value = 2166136261
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i)
    value = Math.imul(value, 16777619)
  }
  return (value >>> 0).toString(16).padStart(8, '0')
}

function keyFor(item: Pick<VocabItem, 'text' | 'translation' | 'sentence'>): string {
  return hash(`${CACHE_KEY_VERSION}|${item.text.trim().toLowerCase()}|${item.translation.trim()}|${item.sentence.trim()}`)
}

function notoId(emoji: string): string {
  return Array.from(emoji)
    .map((char) => char.codePointAt(0)!)
    .filter((code) => code !== 0xfe0f)
    .map((code) => code.toString(16))
    .join('_')
}

async function loadManifest(): Promise<Record<string, CacheEntry>> {
  if (!manifestPromise) {
    const pending = AsyncStorage.getItem(MANIFEST_KEY).then((raw) => {
      try {
        const parsed: unknown = raw ? JSON.parse(raw) : {}
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, CacheEntry>)
          : {}
      } catch {
        return {}
      }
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

async function removeFile(entry: CacheEntry): Promise<void> {
  if (!entry.fileName || !CACHE_DIR) return
  await FileSystem.deleteAsync(`${CACHE_DIR}${entry.fileName}`, { idempotent: true }).catch(() => {})
}

async function enforceLimit(manifest: Record<string, CacheEntry>): Promise<void> {
  let total = Object.values(manifest).reduce((sum, entry) => sum + (entry.bytes ?? 0), 0)
  const oldest = Object.entries(manifest).sort(([, a], [, b]) => a.touchedAt - b.touchedAt)
  for (const [key, entry] of oldest) {
    if (total <= CACHE_LIMIT && Object.keys(manifest).length <= CACHE_ENTRY_LIMIT) break
    if (entry.bytes) {
      total -= entry.bytes
      await removeFile(entry)
    }
    delete manifest[key]
  }
}

async function download(url: string, key: string): Promise<{ uri: string; fileName: string; bytes: number } | null> {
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
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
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

/** 返回 null = 请求失败（稍后重试）；[] = 搜到了但没有可用图片 */
async function searchOpenverse(query: string): Promise<Candidate[] | null> {
  try {
    const params = new URLSearchParams({
      q: query,
      page_size: '12',
      license: 'cc0,pdm,by',
      license_type: 'commercial',
      mature: 'false'
    })
    const { ok, body } = await fetchJson<{
      results?: Array<{
        id?: string; title?: string; thumbnail?: string; url?: string; creator?: string
        license?: string; license_version?: string; foreign_landing_url?: string; mature?: boolean
        tags?: Array<{ name?: string }>
      }>
    }>(`https://api.openverse.org/v1/images/?${params}`, OPENVERSE_TIMEOUT_MS)
    if (!ok || !body) return null
    return (body.results ?? []).flatMap((image) => {
      const title = String(image.title ?? '').trim()
      const tags = (image.tags ?? []).map((tag) => tag.name ?? '').join(' ')
      const imageUrl = image.thumbnail || image.url
      if (!image.id || !imageUrl || image.mature || UNSAFE.test(`${title} ${tags}`)) return []
      return [{
        source: 'openverse' as const,
        id: image.id,
        alt: title || query,
        creator: image.creator,
        license: [image.license?.toUpperCase(), image.license_version].filter(Boolean).join(' '),
        sourceUrl: image.foreign_landing_url,
        imageUrl
      }]
    })
  } catch {
    return null
  }
}

/** 返回 null = 请求失败（稍后重试）；[] = 搜到了但没有可用图片 */
async function searchCommons(query: string): Promise<Candidate[] | null> {
  try {
    const params = new URLSearchParams({
      action: 'query', generator: 'search', gsrsearch: query, gsrnamespace: '6', gsrlimit: '10',
      prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '512', format: 'json', origin: '*'
    })
    const { ok, body } = await fetchJson<{
      query?: { pages?: Record<string, {
        pageid?: number; title?: string; imageinfo?: Array<{
          thumburl?: string; url?: string; descriptionurl?: string
          extmetadata?: Record<string, { value?: string }>
        }>
      }> }
    }>(`https://commons.wikimedia.org/w/api.php?${params}`)
    if (!ok || !body) return null
    return Object.values(body.query?.pages ?? {}).flatMap((page) => {
      const info = page.imageinfo?.[0]
      const meta = info?.extmetadata ?? {}
      const imageUrl = info?.thumburl || info?.url
      const license = String(meta.LicenseShortName?.value ?? '').replace(/<[^>]*>/g, '').trim()
      const title = String(page.title ?? '').replace(/^File:/i, '').trim()
      if (!page.pageid || !imageUrl || !/(?:public domain|cc0|cc by)/i.test(license) || UNSAFE.test(title)) return []
      return [{
        source: 'wikimedia' as const,
        id: String(page.pageid),
        alt: title || query,
        creator: String(meta.Artist?.value ?? '').replace(/<[^>]*>/g, '').trim() || undefined,
        license,
        sourceUrl: info?.descriptionurl,
        imageUrl
      }]
    })
  } catch {
    return null
  }
}

function publicResult(entry: CacheEntry): MobileVocabVisual {
  return {
    source: entry.source,
    id: entry.id,
    uri: entry.uri,
    emoji: entry.emoji,
    alt: entry.alt,
    creator: entry.creator,
    license: entry.license,
    sourceUrl: entry.sourceUrl
  }
}

/** 图片缓存不进入生词 AsyncStorage；缓存目录可被系统回收，丢失后会自动重建。 */
export async function vocabVisualGet(
  item: Pick<VocabItem, 'text' | 'translation' | 'sentence'>,
  refresh = false
): Promise<MobileVocabVisual | null> {
  const manifest = await loadManifest()
  const key = keyFor(item)
  let current: CacheEntry | undefined = manifest[key]
  if (current && !refresh) {
    if (current.fileName) {
      const info = await FileSystem.getInfoAsync(`${CACHE_DIR}${current.fileName}`).catch(() => null)
      if (info?.exists) {
        current.touchedAt = Date.now()
        current.uri = `${CACHE_DIR}${current.fileName}`
        scheduleTouchSave(manifest)
        return publicResult(current)
      }
      delete manifest[key]
      current = undefined
    } else if (current.emoji) {
      current.touchedAt = Date.now()
      scheduleTouchSave(manifest)
      return publicResult(current)
    } else if (current.retryAt && current.retryAt > Date.now()) {
      return null
    }
  }

  const rejected = new Set(current?.rejected ?? [])
  if (refresh && current) {
    rejected.add(`${current.source}:${current.id}`)
    await removeFile(current)
  }

  const word = item.text.trim().toLowerCase()
  const emoji = EMOJI[word]
  if (emoji) {
    const id = notoId(emoji)
    if (!rejected.has(`noto:${id}`)) {
      const url = `https://raw.githubusercontent.com/googlefonts/noto-emoji/main/2D/png/128/emoji_u${id}.png`
      const file = await download(url, key)
      const entry: CacheEntry = {
        source: 'noto', id, alt: item.text, emoji,
        uri: file?.uri, fileName: file?.fileName, bytes: file?.bytes,
        creator: 'Google Noto Emoji', license: 'Apache 2.0',
        sourceUrl: 'https://github.com/googlefonts/noto-emoji',
        rejected: [...rejected], touchedAt: Date.now()
      }
      manifest[key] = entry
      await enforceLimit(manifest)
      await saveManifest(manifest)
      return publicResult(entry)
    }
  }

  const noun = /(?:^|[;；\s])n\./i.test(item.translation) || /名词/.test(item.translation)
  const abstractSuffix = /(?:tion|sion|ness|ity|ment|ance|ence|ship|hood|ism|dom|cy|th)$/i
  const imageable = noun && !abstractSuffix.test(word)
  let searchFailed = false
  if (imageable) {
    // 两个来源同时搜：Openverse 冷查询要 15s 左右，不能让 Commons 排在它后面再等；候选仍以 Openverse 优先
    const [openverse, commons] = await Promise.all([searchOpenverse(word), searchCommons(word)])
    searchFailed = openverse === null || commons === null
    for (const candidate of [...(openverse ?? []), ...(commons ?? [])]) {
      if (rejected.has(`${candidate.source}:${candidate.id}`)) continue
      const file = await download(candidate.imageUrl, key)
      if (!file) continue
      const entry: CacheEntry = {
        source: candidate.source,
        id: candidate.id,
        alt: candidate.alt,
        creator: candidate.creator,
        license: candidate.license,
        sourceUrl: candidate.sourceUrl,
        uri: file.uri,
        fileName: file.fileName,
        bytes: file.bytes,
        rejected: [...rejected],
        touchedAt: Date.now()
      }
      manifest[key] = entry
      await enforceLimit(manifest)
      await saveManifest(manifest)
      return publicResult(entry)
    }
  }

  manifest[key] = {
    source: 'openverse', id: 'none', alt: item.text,
    rejected: [...rejected],
    retryAt: Date.now() + (searchFailed ? FAILURE_RETRY_MS : NEGATIVE_CACHE_MS),
    touchedAt: Date.now()
  }
  await enforceLimit(manifest)
  await saveManifest(manifest)
  return null
}
