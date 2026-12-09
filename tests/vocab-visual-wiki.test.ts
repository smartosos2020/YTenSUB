import { describe, expect, it, vi } from 'vitest'
import { WikipediaBatcher, wikipediaHitId, type WikiFetchJson, type WikiResponse } from '../src/shared/vocab-visual-wiki'

/** 模拟维基 API：按请求里的 titles 返回对应页面（带 normalized / redirects，和真实接口一样） */
const EN: Record<string, { title: string; redirectFrom?: string; page: Record<string, unknown> }> = {
  scaffold: {
    title: 'Scaffolding',
    redirectFrom: 'Scaffold',
    page: { pageid: 1, title: 'Scaffolding', pageimage: 'Scaffold.jpg', langlinks: [{ lang: 'zh', title: '腳手架' }] }
  },
  inflation: {
    title: 'Inflation',
    page: { pageid: 2, title: 'Inflation', pageimage: 'Inflation_chart.png', langlinks: [{ lang: 'zh', title: '通货膨胀' }] }
  },
  surplus: { title: 'Surplus', page: { pageid: 3, title: 'Surplus', pageprops: { disambiguation: '' }, langlinks: [] } }
}

/** 中文维基：用释义里的中文义项查（繁简转换、重定向和真实接口一样回报） */
const ZH: Record<string, { converted?: string; redirectTo?: string; page?: Record<string, unknown> }> = {
  结合: { page: { pageid: 11, title: '结合律', pageimage: 'Assoc.png', langlinks: [{ lang: 'en', title: 'Associative property' }] } },
  债券: { page: { pageid: 12, title: '债券', pageimage: 'Bond_certificate.jpg', langlinks: [{ lang: 'en', title: 'Bond (finance)' }] } },
  契约: { page: { pageid: 13, title: '契约', pageimage: 'Contract.jpg', langlinks: [{ lang: 'en', title: 'Contract' }] } },
  养老金: { converted: '養老金', redirectTo: '退休金' },
  退休金: { page: { pageid: 14, title: '退休金', pageimage: 'Pension.jpg', langlinks: [{ lang: 'en', title: 'Pension' }] } },
  幸福: { page: { pageid: 15, title: '幸福', pageimage: 'Happy.jpg', langlinks: [{ lang: 'en', title: 'Happiness' }] } },
  储备: { page: { pageid: 16, title: '储备', pageimage: 'NonFree_logo.png', langlinks: [{ lang: 'en', title: 'Reserve (accounting)' }] } },
  国库: { page: { pageid: 18, title: '国库', pageimage: 'A_coin_icon.svg', langlinks: [{ lang: 'en', title: 'Treasury' }] } },
  财政部: { page: { pageid: 19, title: '财政部', pageimage: 'Ministry.jpg', langlinks: [{ lang: 'en', title: 'Ministry of finance' }] } },
  保护区: { redirectTo: '自然保护区' },
  自然保护区: { page: { pageid: 17, title: '自然保护区', pageimage: 'Park.jpg', langlinks: [{ lang: 'en', title: 'Nature reserve' }] } }
}

function zhSensePages(titles: string[]): Record<string, unknown> {
  const converted: Array<{ from: string; to: string }> = []
  const redirects: Array<{ from: string; to: string }> = []
  const pages: Array<Record<string, unknown>> = []
  for (const t of titles) {
    const hit = ZH[t]
    if (!hit) {
      pages.push({ title: t, missing: true })
      continue
    }
    let page = hit.page
    if (hit.converted) converted.push({ from: t, to: hit.converted })
    if (hit.redirectTo) {
      redirects.push({ from: hit.converted ?? t, to: hit.redirectTo })
      page = ZH[hit.redirectTo].page
    }
    if (page && !pages.includes(page)) pages.push(page)
  }
  return { query: { converted, redirects, pages } }
}

/** 图片被多少个条目用：侧栏图标用得很多；没列出的都只有 1 个 */
const USES: Record<string, number> = { 'File:A_coin_icon.svg': 600 }

/** 和真实接口一样：条数上限 500 按整批、按文件名顺序分，用光了就带 continue */
function fileUsage(titles: string[]): Record<string, unknown> {
  let left = 500
  let cut = false
  const pages = [...titles].sort().map((t) => {
    const title = t.replace(/_/g, ' ')
    const uses = USES[t] ?? 1
    if (left <= 0) {
      cut = true
      return { title, missing: true, known: true }
    }
    const take = Math.min(uses, left)
    left -= take
    if (take < uses) cut = true
    return { title, missing: true, known: true, fileusage: Array.from({ length: take }, (_, i) => ({ pageid: i + 1 })) }
  })
  const query = { normalized: titles.map((t) => ({ from: t, to: t.replace(/_/g, ' ') })), pages }
  return cut ? { continue: { fucontinue: 'x|1', continue: '||' }, query } : { batchcomplete: true, query }
}

function titlesOf(url: string): string[] {
  return (new URL(url).searchParams.get('titles') ?? '').split('|')
}

function wikiApi(overrides: { status?: (url: string, call: number) => WikiResponse | undefined } = {}) {
  let call = 0
  const fn = vi.fn<WikiFetchJson>(async (url: string) => {
    call++
    const forced = overrides.status?.(url, call)
    if (forced) return forced
    const titles = titlesOf(url)
    if (url.includes('prop=fileusage')) return { ok: true, status: 200, body: fileUsage(titles) }
    if (url.startsWith('https://zh.wikipedia.org/') && url.includes('prop=pageimages')) {
      return { ok: true, status: 200, body: zhSensePages(titles) }
    }
    if (url.startsWith('https://zh.wikipedia.org/') && !url.includes('prop=imageinfo')) {
      return {
        ok: true,
        status: 200,
        body: { query: { pages: titles.map((t) => ({ title: t, varianttitles: { 'zh-cn': t.replace('腳', '脚') } })) } }
      }
    }
    if (url.includes('prop=imageinfo')) {
      return {
        ok: true,
        status: 200,
        body: {
          query: {
            normalized: titles.map((t) => ({ from: t, to: t.replace(/_/g, ' ') })),
            pages: titles.map((t) => ({
              title: t.replace(/_/g, ' '),
              imageinfo: [{
                thumburl: `https://upload.wikimedia.org/${t.slice(5)}`,
                descriptionurl: `https://commons.wikimedia.org/wiki/${t}`,
                extmetadata: { LicenseShortName: { value: t.startsWith('File:NonFree') ? 'Fair use' : 'CC BY-SA 4.0' } }
              }]
            }))
          }
        }
      }
    }
    const normalized = titles.map((t) => ({ from: t, to: t.charAt(0).toUpperCase() + t.slice(1) }))
    const redirects: Array<{ from: string; to: string }> = []
    const pages: Array<Record<string, unknown>> = []
    for (const t of titles) {
      const hit = EN[t.toLowerCase()]
      if (!hit) {
        pages.push({ title: t.charAt(0).toUpperCase() + t.slice(1), missing: true })
        continue
      }
      if (hit.redirectFrom) redirects.push({ from: hit.redirectFrom, to: hit.title })
      pages.push(hit.page)
    }
    return { ok: true, status: 200, body: { query: { normalized, redirects, pages } } }
  })
  return fn
}

const instant = { delayMs: 0, sleep: vi.fn(async (_ms: number) => {}) }

describe('WikipediaBatcher', () => {
  it('同一时间要查的词凑成一批：几个词也只发 3 次请求，结果各归各的', async () => {
    const fetchJson = wikiApi()
    const wiki = new WikipediaBatcher(fetchJson, instant)
    const [scaffold, inflation, surplus, nothing] = await Promise.all([
      wiki.lookup('scaffold', 'n. 脚手架, 绞刑台'),
      wiki.lookup('inflation', 'n. 胀大, 夸张, 通货膨胀'),
      wiki.lookup('surplus', 'n. 剩余, 过剩, 盈余'),
      wiki.lookup('mindboggling', '令人难以置信的')
    ])
    expect(scaffold).toMatchObject({ pageId: 1, zhTitle: '脚手架', image: { imageUrl: 'https://upload.wikimedia.org/Scaffold.jpg' } })
    expect(inflation).toMatchObject({ pageId: 2, zhTitle: '通货膨胀', image: { imageUrl: 'https://upload.wikimedia.org/Inflation_chart.png' } })
    expect(surplus).toBeUndefined()
    expect(nothing).toBeUndefined()
    // 词条一次、繁体名转简体一次（通货膨胀本来就对得上，不用转）、图片授权一次；
    // surplus 的英文词条是消歧义页，再拿名词义项查一次中文维基（都没有，不再查图片授权）
    expect(fetchJson).toHaveBeenCalledTimes(4)
    expect(titlesOf(fetchJson.mock.calls[0][0])).toEqual(['scaffold', 'inflation', 'surplus', 'mindboggling'])
    expect(titlesOf(fetchJson.mock.calls[1][0])).toEqual(['腳手架'])
    expect(titlesOf(fetchJson.mock.calls[3][0])).toEqual(['剩余', '过剩', '盈余'])
  })

  it('被限流（429）时按 Retry-After 等一会儿再查，不直接算失败', async () => {
    const sleep = vi.fn(async (_ms: number) => {})
    const fetchJson = wikiApi({
      status: (_url, call) => (call === 1 ? { ok: false, status: 429, retryAfterSec: 3 } : undefined)
    })
    const wiki = new WikipediaBatcher(fetchJson, { delayMs: 0, sleep })
    expect(await wiki.lookup('inflation', 'n. 通货膨胀')).toMatchObject({ pageId: 2 })
    expect(sleep).toHaveBeenCalledWith(3000)
  })

  it('一直被限流就算请求失败（null），稍后重试', async () => {
    const fetchJson = wikiApi({ status: () => ({ ok: false, status: 429 }) })
    const sleep = vi.fn(async (_ms: number) => {})
    const wiki = new WikipediaBatcher(fetchJson, { delayMs: 0, sleep })
    expect(await wiki.lookup('inflation', 'n. 通货膨胀')).toBeNull()
    expect(fetchJson).toHaveBeenCalledTimes(3)
    // 没有 Retry-After 时退避：5 秒、10 秒
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([5000, 10000])
  })

  it('连接错误再试一次：偶发错误不让整批记成失败', async () => {
    let call = 0
    const api = wikiApi()
    const fetchJson = vi.fn<WikiFetchJson>(async (url) => {
      if (++call === 1) throw new TypeError('fetch failed')
      return api(url)
    })
    const wiki = new WikipediaBatcher(fetchJson, instant)
    expect(await wiki.lookup('inflation', 'n. 通货膨胀')).toMatchObject({ pageId: 2 })
  })

  it('一直断网就算失败（null），只多试一次', async () => {
    const fetchJson = vi.fn<WikiFetchJson>(async () => {
      throw new TypeError('Network request failed')
    })
    const wiki = new WikipediaBatcher(fetchJson, instant)
    expect(await wiki.lookup('inflation', 'n. 通货膨胀')).toBeNull()
    expect(fetchJson).toHaveBeenCalledTimes(2)
  })

  it('服务端 5xx 也等一会儿重试', async () => {
    const api = wikiApi()
    let call = 0
    const fetchJson = vi.fn<WikiFetchJson>(async (url) => (++call === 1 ? { ok: false, status: 502 } : api(url)))
    const wiki = new WikipediaBatcher(fetchJson, instant)
    expect(await wiki.lookup('inflation', 'n. 通货膨胀')).toMatchObject({ pageId: 2 })
  })

  it('其他 4xx（如 400）不重试，直接算失败', async () => {
    const fetchJson = vi.fn<WikiFetchJson>(async () => ({ ok: false, status: 400 }))
    const wiki = new WikipediaBatcher(fetchJson, instant)
    expect(await wiki.lookup('inflation', 'n. 通货膨胀')).toBeNull()
    expect(fetchJson).toHaveBeenCalledTimes(1)
  })

  it('转简体失败且原名对不上：算失败；原名已对得上就不受影响', async () => {
    const fetchJson = wikiApi({
      status: (url) => (url.startsWith('https://zh.wikipedia.org/') ? { ok: false, status: 500 } : undefined)
    })
    const wiki = new WikipediaBatcher(fetchJson, instant)
    const [scaffold, inflation] = await Promise.all([
      wiki.lookup('scaffold', 'n. 脚手架'),
      wiki.lookup('inflation', 'n. 通货膨胀')
    ])
    expect(scaffold).toBeNull()
    expect(inflation).toMatchObject({ pageId: 2 })
  })

  it('一批最多 50 个词，多出来的排到下一批', async () => {
    const fetchJson = wikiApi()
    const wiki = new WikipediaBatcher(fetchJson, instant)
    const words = Array.from({ length: 51 }, (_, i) => `word${i}`)
    await Promise.all(words.map((w) => wiki.lookup(w, 'n. 词')))
    const pageCalls = fetchJson.mock.calls.filter(([url]) => url.startsWith('https://en.wikipedia.org/'))
    expect(pageCalls.map(([url]) => titlesOf(url).length)).toEqual([50, 1])
  })

  it('带“|”的词不能放进批量标题里：直接按没有处理', async () => {
    const fetchJson = wikiApi()
    const wiki = new WikipediaBatcher(fetchJson, instant)
    expect(await wiki.lookup('a|b', 'n. 词')).toBeUndefined()
    expect(fetchJson).not.toHaveBeenCalled()
  })
})

describe('中文释义反查中文维基', () => {
  it('英文词条配不上图：按名词义项顺序查中文维基，英文版名里出现生词的才用', async () => {
    const fetchJson = wikiApi()
    const wiki = new WikipediaBatcher(fetchJson, instant)
    // 结合 → Associative property（没出现 bond），债券 → Bond (finance)（对上），契约 → Contract
    const hit = await wiki.lookup('bond', 'n. 结合, 债券, 契约; vt. 存入关栈')
    expect(hit).toMatchObject({
      wiki: 'zh',
      pageId: 12,
      zhTitle: '债券',
      image: { imageUrl: 'https://upload.wikimedia.org/Bond_certificate.jpg' }
    })
    expect(wikipediaHitId(hit!)).toBe('zh:12')
    // 英文词条 → 中文维基（只查名词义项，不查 vt. 的“存入关栈”）→ 图片用量 → 中文维基上的图片授权
    const calls = fetchJson.mock.calls.map(([url]) => url)
    expect(calls).toHaveLength(4)
    expect(titlesOf(calls[1])).toEqual(['结合', '债券', '契约'])
    // 只有对得上的义项的图才查用量（结合律的图不查）
    expect(calls[2]).toContain('prop=fileusage')
    expect(titlesOf(calls[2])).toEqual(['File:Bond_certificate.jpg'])
    expect(calls[3]).toMatch(/^https:\/\/zh\.wikipedia\.org\/.*prop=imageinfo/)
    expect(titlesOf(calls[3])).toEqual(['File:Bond_certificate.jpg'])
  })

  it('跟着繁简转换和重定向找到词条；显示的中文名用释义里的原词', async () => {
    const wiki = new WikipediaBatcher(wikiApi(), instant)
    expect(await wiki.lookup('pension', 'n. 养老金')).toMatchObject({ wiki: 'zh', pageId: 14, zhTitle: '养老金' })
  })

  it('英文版名与生词对不上就不用（幸福 → Happiness 不能配 welfare）', async () => {
    const wiki = new WikipediaBatcher(wikiApi(), instant)
    expect(await wiki.lookup('welfare', 'n. 幸福, 福利')).toBeUndefined()
  })

  it('靠前义项的图授权不自由，就用下一个对得上的义项', async () => {
    const wiki = new WikipediaBatcher(wikiApi(), instant)
    // 储备 → Reserve (accounting) 只有非自由图片；保护区 → Nature reserve 可用
    expect(await wiki.lookup('reserve', 'n. 储备, 保护区')).toMatchObject({ wiki: 'zh', pageId: 17, zhTitle: '保护区' })
  })

  it('英文词条已有图就不再查中文维基；没有名词义项的也不查', async () => {
    const fetchJson = wikiApi()
    const wiki = new WikipediaBatcher(fetchJson, instant)
    await Promise.all([wiki.lookup('inflation', 'n. 通货膨胀'), wiki.lookup('reckon', 'vt. 测算, 估计'), wiki.lookup('wacky', '古怪的, 乖僻的')])
    const zhPageCalls = fetchJson.mock.calls.filter(([url]) => url.startsWith('https://zh.wikipedia.org/') && url.includes('prop=pageimages'))
    expect(zhPageCalls).toHaveLength(0)
  })

  it('侧栏、导航模板里的图标（被很多条目用）不要：国库拿到的钱币图标不配给 treasury', async () => {
    const fetchJson = wikiApi()
    const wiki = new WikipediaBatcher(fetchJson, instant)
    expect(await wiki.lookup('treasury', 'n. 国库, 财政部')).toBeUndefined()
    expect(fetchJson.mock.calls.some(([url]) => url.includes('prop=imageinfo'))).toBe(false)
  })

  it('用量额度被图标用光：其余的图再数一轮，照样能配', async () => {
    const fetchJson = wikiApi()
    const wiki = new WikipediaBatcher(fetchJson, instant)
    const [treasury, bond] = await Promise.all([wiki.lookup('treasury', 'n. 国库'), wiki.lookup('bond', 'n. 债券')])
    expect(treasury).toBeUndefined()
    expect(bond).toMatchObject({ wiki: 'zh', pageId: 12 })
    const usageCalls = fetchJson.mock.calls.filter(([url]) => url.includes('prop=fileusage')).map(([url]) => titlesOf(url))
    expect(usageCalls).toEqual([['File:A_coin_icon.svg', 'File:Bond_certificate.jpg'], ['File:Bond_certificate.jpg']])
  })

  it('两轮都数不清用量的图宁可不配', async () => {
    const fetchJson = wikiApi({
      status: (url) =>
        url.includes('prop=fileusage') ? { ok: true, status: 200, body: { continue: { fucontinue: 'x|1' }, query: { pages: [] } } } : undefined
    })
    const wiki = new WikipediaBatcher(fetchJson, instant)
    expect(await wiki.lookup('bond', 'n. 债券')).toBeUndefined()
    expect(fetchJson.mock.calls.filter(([url]) => url.includes('prop=fileusage'))).toHaveLength(2)
  })

  it('图片用量查询失败：算失败，稍后重试', async () => {
    const fetchJson = wikiApi({ status: (url) => (url.includes('prop=fileusage') ? { ok: false, status: 400 } : undefined) })
    const wiki = new WikipediaBatcher(fetchJson, instant)
    expect(await wiki.lookup('bond', 'n. 债券')).toBeNull()
  })

  it('中文维基请求失败：这些词算失败（稍后重试），英文词条的结果不受影响', async () => {
    const fetchJson = wikiApi({
      status: (url) => (url.startsWith('https://zh.wikipedia.org/') && url.includes('prop=pageimages') ? { ok: false, status: 400 } : undefined)
    })
    const wiki = new WikipediaBatcher(fetchJson, instant)
    const [inflation, bond] = await Promise.all([wiki.lookup('inflation', 'n. 通货膨胀'), wiki.lookup('bond', 'n. 债券')])
    expect(inflation).toMatchObject({ wiki: 'en', pageId: 2 })
    expect(bond).toBeNull()
  })
})
