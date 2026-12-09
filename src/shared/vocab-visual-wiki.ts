/**
 * 维基百科配图的批量查询（桌面端与手机端共用）。
 *
 * Wikimedia 2026 年起按客户端限流：没有联系方式的客户端每分钟只给 10 次请求。
 * 生词本一打开就有几十个词要查，一个词三次请求很快就被 429 拒掉。这里把同一时间要查的词
 * 凑成一批（最多 50 个），每批固定三次请求：词条 → 中文名转简体 → 图片授权；
 * 英文词条配不上图的名词，再用释义里的中文义项反查中文维基（词条 → 图片用量 → 图片授权，通常三次请求）。
 * 批与批排队执行，被限流时按 Retry-After 等一会儿再查。
 */
import {
  englishTitleMentions,
  nounSenses,
  parseWikipediaImage,
  parseWikipediaPage,
  parseZhSensePage,
  parseZhVariant,
  wikipediaImageInfoUrl,
  wikipediaPageUrl,
  wikipediaTitleMatches,
  zhFileUsageUrl,
  zhSensePageUrl,
  zhVariantUrl,
  ZH_IMAGE_MAX_USES,
  type WikipediaImage
} from './vocab-visual-match'

export interface WikiResponse {
  ok: boolean
  status: number
  /** 429 / 503 响应里的 Retry-After（秒） */
  retryAfterSec?: number
  body?: unknown
}

/** 各端自己实现：带 User-Agent 与超时；网络错误直接抛出 */
export type WikiFetchJson = (url: string) => Promise<WikiResponse>

export interface WikipediaHit {
  /** en = 英文词条（中文名核对释义）；zh = 用释义里的中文义项反查的中文词条 */
  wiki: 'en' | 'zh'
  pageId: number
  /** 中文名：英文词条的中文版名（已转简体），或反查用的中文义项 */
  zhTitle: string
  image: WikipediaImage
}

/** 缓存与“换一张图”用的来源 id：两个维基的 pageid 会重号，中文的加前缀 */
export function wikipediaHitId(hit: WikipediaHit): string {
  return hit.wiki === 'zh' ? `zh:${hit.pageId}` : String(hit.pageId)
}

/** 有图 / undefined = 确实没有 / null = 请求失败（稍后重试） */
export type WikipediaLookup = WikipediaHit | null | undefined

export interface WikipediaBatcherOptions {
  /** 收集同一批词的等待时间；0 = 只收集同一轮同步调用里的 */
  delayMs?: number
  sleep?: (ms: number) => Promise<void>
}

const MAX_BATCH = 50
/** 429 / 5xx 最多再试两次 */
const MAX_RETRIES = 2
const NETWORK_RETRY_MS = 2_000
const DEFAULT_BACKOFF_MS = 5_000
const MAX_WAIT_MS = 30_000

interface Pending {
  word: string
  translation: string
  resolve: (result: WikipediaLookup) => void
}

type Page = Record<string, unknown>

const single = (page: Page | undefined): unknown => ({ query: { pages: page ? [page] : [] } })

function chunks<T>(items: T[], size = MAX_BATCH): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/**
 * 批量查询时把请求的标题对到返回的页面：跟着 normalized / redirects 走；
 * 只查了一个标题、只回来一个页面时直接对上。
 */
export function pagesByRequestedTitle(body: unknown, titles: string[]): Map<string, Page> {
  const query = (body as { query?: Record<string, unknown> } | null)?.query ?? {}
  const pages = (query.pages as Page[] | undefined) ?? []
  const out = new Map<string, Page>()
  if (titles.length === 1 && pages.length === 1) {
    out.set(titles[0], pages[0])
    return out
  }
  const alias = new Map<string, string>()
  for (const list of [query.normalized, query.converted, query.redirects]) {
    for (const item of (list as Array<{ from?: string; to?: string }> | undefined) ?? []) {
      if (item.from && item.to) alias.set(item.from, item.to)
    }
  }
  const byTitle = new Map(pages.map((p) => [String(p.title ?? ''), p]))
  for (const title of titles) {
    let t = title
    for (let i = 0; i < 5 && alias.has(t); i++) t = alias.get(t) as string
    const page = byTitle.get(t)
    if (page) out.set(title, page)
  }
  return out
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export class WikipediaBatcher {
  private queue: Pending[] = []
  private scheduled = false
  private chain: Promise<void> = Promise.resolve()
  private readonly delayMs: number
  private readonly sleep: (ms: number) => Promise<void>

  constructor(
    private readonly fetchJson: WikiFetchJson,
    options: WikipediaBatcherOptions = {}
  ) {
    this.delayMs = options.delayMs ?? 300
    this.sleep = options.sleep ?? defaultSleep
  }

  lookup(word: string, translation: string): Promise<WikipediaLookup> {
    const w = word.trim()
    // 批量标题用“|”分隔：带“|”的词放不进去
    if (!w || w.includes('|')) return Promise.resolve(undefined)
    return new Promise((resolve) => {
      this.queue.push({ word: w, translation, resolve })
      this.schedule()
    })
  }

  private schedule(): void {
    if (this.scheduled) return
    this.scheduled = true
    const start = (): void => {
      this.scheduled = false
      this.chain = this.chain.then(() => this.drain())
    }
    if (this.delayMs > 0) setTimeout(start, this.delayMs)
    else queueMicrotask(start)
  }

  /** 批与批排队执行：一批跑完再取下一批 */
  private async drain(): Promise<void> {
    while (this.queue.length > 0) {
      const batch = this.queue.splice(0, MAX_BATCH)
      try {
        const results = await this.runBatch(batch)
        batch.forEach((p, i) => p.resolve(results[i]))
      } catch {
        for (const p of batch) p.resolve(null)
      }
    }
  }

  /**
   * 一批几十个词挂在同一次请求上，偶发错误不能让整批都记成失败：
   * 429 / 5xx 按 Retry-After（没有就 5 秒、10 秒）等一会儿再查，最多两次；连接错误再试一次，仍失败就抛出。
   */
  private async request(url: string): Promise<unknown | null> {
    for (let attempt = 0; ; attempt++) {
      let res: WikiResponse
      try {
        res = await this.fetchJson(url)
      } catch (error) {
        if (attempt >= 1) throw error
        await this.sleep(NETWORK_RETRY_MS)
        continue
      }
      if (res.ok) return res.body ?? null
      if ((res.status !== 429 && res.status < 500) || attempt >= MAX_RETRIES) return null
      const wait = res.retryAfterSec && res.retryAfterSec > 0 ? res.retryAfterSec * 1000 : DEFAULT_BACKOFF_MS * 2 ** attempt
      await this.sleep(Math.min(wait, MAX_WAIT_MS))
    }
  }

  private async runBatch(batch: Pending[]): Promise<WikipediaLookup[]> {
    const words = [...new Set(batch.map((p) => p.word))]
    const body = await this.request(wikipediaPageUrl(words))
    if (body === null) return batch.map(() => null)
    const pages = pagesByRequestedTitle(body, words)
    const results: WikipediaLookup[] = batch.map(() => undefined)
    const parsed = batch.map((p) => parseWikipediaPage(single(pages.get(p.word))))

    // 中文名本来就对得上释义的不用转简体；其余的一次转完
    const needVariant = [
      ...new Set(
        parsed.flatMap((page, i) => (page && !wikipediaTitleMatches(page.zhTitle, batch[i].translation) ? [page.zhTitle] : []))
      )
    ]
    let variants = new Map<string, Page>()
    let variantFailed = false
    if (needVariant.length > 0) {
      try {
        const zh = await this.request(zhVariantUrl(needVariant))
        if (zh === null) variantFailed = true
        else variants = pagesByRequestedTitle(zh, needVariant)
      } catch {
        variantFailed = true
      }
    }

    const matched: Array<{ index: number; pageId: number; zhTitle: string; file: string }> = []
    parsed.forEach((page, i) => {
      if (!page) return
      let zhTitle = page.zhTitle
      if (!wikipediaTitleMatches(zhTitle, batch[i].translation)) {
        zhTitle = parseZhVariant(single(variants.get(page.zhTitle)), page.zhTitle)
        if (!wikipediaTitleMatches(zhTitle, batch[i].translation)) {
          results[i] = variantFailed ? null : undefined
          return
        }
      }
      matched.push({ index: i, pageId: page.pageId, zhTitle, file: page.imageFile })
    })
    // 只有等图片授权的这几个词会因为这次请求失败而记成失败
    const files = [...new Set(matched.map((m) => `File:${m.file}`))]
    const infoPages = files.length > 0 ? await this.requestPages(files, (chunk) => wikipediaImageInfoUrl(chunk.map((f) => f.slice(5)))) : null
    for (const m of matched) {
      if (!infoPages) {
        results[m.index] = null
        continue
      }
      const image = parseWikipediaImage(single(infoPages.get(`File:${m.file}`)))
      results[m.index] = image ? { wiki: 'en', pageId: m.pageId, zhTitle: m.zhTitle, image } : undefined
    }
    await this.zhSenseRoute(batch, results)
    return results
  }

  /** 多批请求，任何一批失败就返回 null（这些词稍后整体重试） */
  private async requestPages(titles: string[], url: (chunk: string[]) => string): Promise<Map<string, Page> | null> {
    const out = new Map<string, Page>()
    for (const chunk of chunks(titles)) {
      let body: unknown | null
      try {
        body = await this.request(url(chunk))
      } catch {
        return null
      }
      if (body === null) return null
      for (const [title, page] of pagesByRequestedTitle(body, chunk)) out.set(title, page)
    }
    return out
  }

  /**
   * 中文维基的首图常常取到侧栏、导航模板里的图（债券、退休金都拿到同一个钱币图标）：
   * 被超过 ZH_IMAGE_MAX_USES 个条目用过的图不要。返回要丢掉的图；请求失败返回 null。
   * fileusage 的条数上限按整批算，被大量使用的图会把额度用光：有 continue 时，
   * 已超标的直接丢，其余的再数一轮；两轮还数不清的宁可不配。
   */
  private async overusedFiles(files: string[]): Promise<Set<string> | null> {
    const drop = new Set<string>()
    let pending = files
    for (let round = 0; round < 2 && pending.length > 0; round++) {
      const next: string[] = []
      for (const chunk of chunks(pending)) {
        let body: unknown | null
        try {
          body = await this.request(zhFileUsageUrl(chunk))
        } catch {
          return null
        }
        if (body === null) return null
        const titles = chunk.map((f) => `File:${f}`)
        const pages = pagesByRequestedTitle(body, titles)
        const complete = !(body as { continue?: unknown }).continue
        chunk.forEach((file, i) => {
          const uses = ((pages.get(titles[i])?.fileusage as unknown[] | undefined) ?? []).length
          if (uses > ZH_IMAGE_MAX_USES) drop.add(file)
          else if (!complete) next.push(file)
        })
      }
      pending = next
    }
    for (const file of pending) drop.add(file)
    return drop
  }

  /**
   * 第二条路：英文词条确实没有可用图片（undefined）的词，拿释义里的名词义项（按顺序，最多 4 个）查中文维基。
   * 两头核对才用：中文是释义里的原词，中文词条的英文版名里出现这个生词（bond → 债券 → Bond (finance)）。
   * 模板图标不要；第一个对得上且图片授权可用的义项胜出。
   */
  private async zhSenseRoute(batch: Pending[], results: WikipediaLookup[]): Promise<void> {
    const wanted = batch.flatMap((p, index) => {
      if (results[index] !== undefined) return []
      const senses = nounSenses(p.translation)
      return senses.length > 0 ? [{ index, word: p.word, senses }] : []
    })
    if (wanted.length === 0) return

    const pages = await this.requestPages([...new Set(wanted.flatMap((w) => w.senses))], zhSensePageUrl)
    if (!pages) {
      for (const w of wanted) results[w.index] = null
      return
    }
    let options = wanted.map((w) => ({
      index: w.index,
      found: w.senses.flatMap((sense) => {
        const page = parseZhSensePage(single(pages.get(sense)))
        return page && englishTitleMentions(page.enTitle, w.word) ? [{ sense, page }] : []
      })
    }))
    const candidates = [...new Set(options.flatMap((o) => o.found.map((f) => f.page.imageFile)))]
    if (candidates.length === 0) return

    const overused = await this.overusedFiles(candidates)
    if (!overused) {
      for (const o of options) if (o.found.length > 0) results[o.index] = null
      return
    }
    options = options.map((o) => ({ ...o, found: o.found.filter((f) => !overused.has(f.page.imageFile)) }))
    const files = [...new Set(options.flatMap((o) => o.found.map((f) => `File:${f.page.imageFile}`)))]
    if (files.length === 0) return

    const info = await this.requestPages(files, (chunk) => wikipediaImageInfoUrl(chunk.map((f) => f.slice(5)), 'zh'))
    for (const o of options) {
      if (o.found.length === 0) continue
      if (!info) {
        results[o.index] = null
        continue
      }
      for (const { sense, page } of o.found) {
        const image = parseWikipediaImage(single(info.get(`File:${page.imageFile}`)))
        if (image) {
          results[o.index] = { wiki: 'zh', pageId: page.pageId, zhTitle: sense, image }
          break
        }
      }
    }
  }
}
