import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { VocabVisualRequest, VocabVisualResult } from '../shared/vocab-visual'
import {
  MULBERRY_ATTRIBUTION,
  NOTO_ATTRIBUTION,
  mulberrySvgUrl,
  notoSvgUrl,
  offlineVisualCandidates,
  parseWikipediaImage,
  parseWikipediaPage,
  parseZhVariant,
  wikipediaEligible,
  wikipediaImageInfoUrl,
  wikipediaPageUrl,
  wikipediaTitleMatches,
  zhVariantUrl
} from '../shared/vocab-visual-match'

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

interface StoredVisual extends Omit<VocabVisualResult, 'imageDataUrl'> {
  fileName?: string
  mime?: string
  bytes?: number
}

interface VisualCacheEntry {
  visual?: StoredVisual
  /** 用户点过“换一张”的图（source:id），本轮不再选 */
  rejected?: string[]
  /** 无图记录：此时间之前不再查找 */
  retryAt?: number
  touchedAt: number
}

interface VisualCandidate extends Omit<StoredVisual, 'fileName' | 'mime' | 'bytes'> {
  imageUrl: string
}

/**
 * 清单格式版本。4 = 图标 + 维基百科（按中文释义核对，人工 emoji 表也核对）；
 * 旧版的清单与图片在启动时整体删除，不等 LRU 慢慢淘汰：
 * 2 及以前是照片库关键词搜索，3 的人工 emoji 表没核对释义。
 */
const MANIFEST_VERSION = 4
const CACHE_LIMIT_BYTES = 10 * 1024 * 1024
const CACHE_ENTRY_LIMIT = 5000
/** 确实没有可用图片：7 天内不再查找 */
const NEGATIVE_CACHE_MS = 7 * 86_400_000
/** 请求失败（超时 / 断网 / 非 2xx）：只冷却半小时，之后重新查找 */
const FAILURE_RETRY_MS = 30 * 60_000
const MAX_IMAGE_BYTES = 1024 * 1024
const FETCH_TIMEOUT_MS = 12_000
const WIKI_HEADERS = { 'Api-User-Agent': 'YTenSUB/0.1 (vocabulary visual aid)' }

function sourceKey(v: Pick<StoredVisual, 'source' | 'id'>): string {
  return `${v.source}:${v.id}`
}

/** 选图只看单词与释义：同一个词出现在不同例句里共用一张图 */
function senseKey(input: VocabVisualRequest): string {
  const raw = [MANIFEST_VERSION, input.text.trim().toLowerCase(), input.translation.trim()].join('|')
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32)
}

function dataUrl(bytes: Buffer, mime: string): string {
  return `data:${mime};base64,${bytes.toString('base64')}`
}

function withoutImageUrl(candidate: VisualCandidate): StoredVisual {
  const visual: Partial<VisualCandidate> = { ...candidate }
  delete visual.imageUrl
  return visual as StoredVisual
}

/**
 * 生词卡配图：独立于主数据的可重建缓存，图片总量按字节做 LRU，上限默认 10MB。
 * 选图规则在 shared/vocab-visual-match.ts（与手机端共用）；这里只负责联网下载与缓存。
 */
export class VocabVisuals {
  private entries = new Map<string, VisualCacheEntry>()
  private readonly inflight = new Map<string, Promise<VocabVisualResult | null>>()

  constructor(
    private readonly manifestFile: string,
    private readonly imageDir: string,
    private readonly fetchFn: FetchLike,
    private readonly maxBytes = CACHE_LIMIT_BYTES
  ) {
    this.load()
  }

  async get(input: VocabVisualRequest, refresh = false): Promise<VocabVisualResult | null> {
    const key = senseKey(input)
    if (!refresh) {
      const pending = this.inflight.get(key)
      if (pending) return pending
    }
    const task = this.resolve(key, input, refresh)
    if (!refresh) this.inflight.set(key, task)
    try {
      return await task
    } finally {
      if (!refresh) this.inflight.delete(key)
    }
  }

  private async resolve(key: string, input: VocabVisualRequest, refresh: boolean): Promise<VocabVisualResult | null> {
    let entry = this.entries.get(key)
    if (entry && !refresh) {
      const hit = this.readEntry(key, entry)
      if (hit) return hit
      if (entry.retryAt && entry.retryAt > Date.now()) return null
    }

    if (!entry) entry = { touchedAt: Date.now() }
    if (refresh && entry.visual) {
      entry.rejected = [...new Set([...(entry.rejected ?? []), sourceKey(entry.visual)])]
      this.removeFile(entry.visual)
      delete entry.visual
      delete entry.retryAt
    }
    const rejected = new Set(entry.rejected ?? [])
    let failed = false

    for (const c of offlineVisualCandidates(input.text, input.translation)) {
      if (rejected.has(sourceKey(c))) continue
      if (c.source === 'noto') {
        const candidate: VisualCandidate = { source: 'noto', id: c.id, alt: c.alt, emoji: c.emoji, ...NOTO_ATTRIBUTION, imageUrl: notoSvgUrl(c.id) }
        // 下载失败时仍返回 Unicode Emoji，不让图标下载拖累复习
        return this.commit(key, entry, (await this.download(key, candidate)) ?? withoutImageUrl(candidate))
      }
      const candidate: VisualCandidate = { source: 'mulberry', id: c.id, alt: c.alt, ...MULBERRY_ATTRIBUTION, imageUrl: mulberrySvgUrl(c.id) }
      const stored = await this.download(key, candidate)
      if (stored) return this.commit(key, entry, stored)
      failed = true
    }

    if (wikipediaEligible(input.translation)) {
      const wiki = await this.wikipediaCandidate(input)
      if (wiki === null) failed = true
      else if (wiki && !rejected.has(sourceKey(wiki))) {
        const stored = await this.download(key, wiki)
        if (stored) return this.commit(key, entry, stored)
        failed = true
      }
    }

    // 换图把候选都换过一轮：下次换图从头开始
    if (refresh && !failed) delete entry.rejected
    entry.retryAt = Date.now() + (failed ? FAILURE_RETRY_MS : NEGATIVE_CACHE_MS)
    entry.touchedAt = Date.now()
    this.entries.set(key, entry)
    this.flush()
    return null
  }

  private commit(key: string, entry: VisualCacheEntry, visual: StoredVisual): VocabVisualResult | null {
    entry.visual = visual
    entry.touchedAt = Date.now()
    delete entry.retryAt
    this.entries.set(key, entry)
    this.evict()
    this.flush()
    return this.readEntry(key, entry)
  }

  /**
   * 维基百科词条首图：词条的中文名（转简体后）要和卡片释义对得上才用。
   * 返回 undefined = 确实没有；null = 请求失败（稍后重试）。
   */
  private async wikipediaCandidate(input: VocabVisualRequest): Promise<VisualCandidate | null | undefined> {
    try {
      const pageRes = await this.fetchWithTimeout(wikipediaPageUrl(input.text), { headers: WIKI_HEADERS })
      if (!pageRes.ok) return null
      const page = parseWikipediaPage(await pageRes.json())
      if (!page) return undefined
      let zhTitle = page.zhTitle
      let variantFailed = false
      try {
        const variantRes = await this.fetchWithTimeout(zhVariantUrl(page.zhTitle), { headers: WIKI_HEADERS })
        if (variantRes.ok) zhTitle = parseZhVariant(await variantRes.json(), page.zhTitle)
        else variantFailed = true
      } catch {
        variantFailed = true
      }
      if (!wikipediaTitleMatches(zhTitle, input.translation)) return variantFailed ? null : undefined
      const infoRes = await this.fetchWithTimeout(wikipediaImageInfoUrl(page.imageFile), { headers: WIKI_HEADERS })
      if (!infoRes.ok) return null
      const image = parseWikipediaImage(await infoRes.json())
      if (!image) return undefined
      return {
        source: 'wikipedia',
        id: String(page.pageId),
        alt: zhTitle,
        creator: image.creator,
        license: image.license,
        licenseUrl: image.licenseUrl,
        sourceUrl: image.sourceUrl,
        imageUrl: image.imageUrl
      }
    } catch {
      return null
    }
  }

  private readEntry(key: string, entry: VisualCacheEntry): VocabVisualResult | null {
    const visual = entry.visual
    if (!visual) return null
    entry.touchedAt = Date.now()
    this.entries.delete(key)
    this.entries.set(key, entry)
    if (!visual.fileName || !visual.mime) return { ...visual }
    try {
      const bytes = fs.readFileSync(path.join(this.imageDir, visual.fileName))
      return { ...visual, imageDataUrl: dataUrl(bytes, visual.mime) }
    } catch {
      this.removeFile(visual)
      delete entry.visual
      return null
    }
  }

  private async download(key: string, candidate: VisualCandidate): Promise<StoredVisual | null> {
    try {
      const response = await this.fetchWithTimeout(candidate.imageUrl)
      if (!response.ok) return null
      const declared = Number(response.headers.get('content-length') ?? 0)
      if (declared > MAX_IMAGE_BYTES) return null
      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return null
      const mime = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
      const allowed = ['image/jpeg', 'image/png', 'image/webp'].includes(mime)
        || (candidate.source !== 'wikipedia' && mime === 'image/svg+xml')
      if (!allowed) return null
      fs.mkdirSync(this.imageDir, { recursive: true })
      const assetHash = crypto.createHash('sha256').update(candidate.imageUrl).digest('hex').slice(0, 16)
      const fileName = `${key}-${assetHash}.img`
      const target = path.join(this.imageDir, fileName)
      fs.writeFileSync(target + '.tmp', bytes)
      fs.renameSync(target + '.tmp', target)
      return { ...withoutImageUrl(candidate), fileName, mime, bytes: bytes.length }
    } catch {
      return null
    }
  }

  private fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = FETCH_TIMEOUT_MS): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    timer.unref()
    return this.fetchFn(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer))
  }

  private removeFile(visual: StoredVisual): void {
    if (!visual.fileName) return
    try {
      fs.unlinkSync(path.join(this.imageDir, visual.fileName))
    } catch {
      // 缓存文件可能已被系统或用户清理。
    }
  }

  private evict(): void {
    let total = this.sizeBytes
    const oldest = [...this.entries.entries()].sort(([, a], [, b]) => a.touchedAt - b.touchedAt)
    for (const [key, entry] of oldest) {
      if (total <= this.maxBytes && this.entries.size <= CACHE_ENTRY_LIMIT) break
      if (entry.visual?.bytes) {
        total -= entry.visual.bytes
        this.removeFile(entry.visual)
      }
      this.entries.delete(key)
    }
  }

  clear(): void {
    for (const entry of this.entries.values()) {
      if (entry.visual) this.removeFile(entry.visual)
    }
    this.entries.clear()
    this.flush()
  }

  get sizeBytes(): number {
    let total = 0
    for (const entry of this.entries.values()) total += entry.visual?.bytes ?? 0
    return total
  }

  private load(): void {
    let raw: { version?: unknown; entries?: Record<string, VisualCacheEntry> } | null
    try {
      raw = JSON.parse(fs.readFileSync(this.manifestFile, 'utf8'))
    } catch {
      raw = null
    }
    if (raw?.version !== MANIFEST_VERSION || !raw.entries || typeof raw.entries !== 'object') {
      // 没有清单、清单损坏或是旧版格式：图片目录整体清掉重来（只是可重建的缓存）
      const hadManifest = fs.existsSync(this.manifestFile)
      try {
        fs.rmSync(this.imageDir, { recursive: true, force: true })
      } catch {
        // 删不掉的旧文件不影响新缓存：文件名带新的 senseKey，不会被误读。
      }
      this.entries.clear()
      if (hadManifest) this.flush()
      return
    }
    this.entries = new Map(
      Object.entries(raw.entries)
        .filter(([, entry]) => entry && typeof entry.touchedAt === 'number')
        .sort(([, a], [, b]) => a.touchedAt - b.touchedAt)
    )
    this.evict()
  }

  flush(): void {
    try {
      fs.mkdirSync(path.dirname(this.manifestFile), { recursive: true })
      const tmp = this.manifestFile + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify({ version: MANIFEST_VERSION, entries: Object.fromEntries(this.entries) }), 'utf8')
      fs.renameSync(tmp, this.manifestFile)
    } catch (error) {
      console.error('[ytensub] 生词图片缓存落盘失败:', error)
    }
  }
}
