import { describe, expect, it, vi } from 'vitest'
import { WikipediaBatcher, type WikiFetchJson, type WikiResponse } from '../src/shared/vocab-visual-wiki'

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
    if (url.startsWith('https://zh.wikipedia.org/')) {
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
                extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' } }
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
    // 词条一次、繁体名转简体一次（通货膨胀本来就对得上，不用转）、图片授权一次
    expect(fetchJson).toHaveBeenCalledTimes(3)
    expect(titlesOf(fetchJson.mock.calls[0][0])).toEqual(['scaffold', 'inflation', 'surplus', 'mindboggling'])
    expect(titlesOf(fetchJson.mock.calls[1][0])).toEqual(['腳手架'])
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
