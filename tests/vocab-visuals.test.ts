import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VocabVisuals } from '../src/main/vocab-visuals'

const dirs: string[] = []

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytensub-visual-test-'))
  dirs.push(dir)
  return dir
}

function cache(fetchFn: typeof fetch, maxBytes?: number, dir = tempDir()): VocabVisuals {
  // 维基批量查询不等凑批、限流重试不真的睡（假时钟下 setTimeout 不会走）
  return new VocabVisuals(path.join(dir, 'manifest.json'), path.join(dir, 'images'), fetchFn, maxBytes, {
    delayMs: 0,
    sleep: async () => {}
  })
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>'
const svg = (): Response => new Response(SVG, { headers: { 'content-type': 'image/svg+xml' } })
const jpeg = (): Response => new Response(new Uint8Array([1, 2, 3, 4]), { headers: { 'content-type': 'image/jpeg' } })

/** 维基百科三步：词条（首图 + 中文版）→ 中文名转简体 → 图片授权信息 */
const WIKI = {
  page: (zhTitle: string) => ({
    query: { pages: [{ pageid: 192232, title: 'Scaffolding', pageimage: 'Scaffold.jpg', langlinks: [{ lang: 'zh', title: zhTitle }] }] }
  }),
  variant: (zhCn: string) => ({ query: { pages: [{ varianttitles: { 'zh-cn': zhCn } }] } }),
  info: {
    query: {
      pages: [{
        imageinfo: [{
          thumburl: 'https://upload.wikimedia.org/scaffold.jpg',
          descriptionurl: 'https://commons.wikimedia.org/wiki/File:Scaffold.jpg',
          extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, Artist: { value: 'Example Author' } }
        }]
      }]
    }
  }
}

interface Routes {
  wikiPage?: unknown
  wikiVariant?: unknown
  wikiInfo?: unknown
  /** 模拟断网：维基百科接口直接 reject */
  wikiOffline?: boolean
  emojiStatus?: number
}

function routed(routes: Routes = {}) {
  return vi.fn(async (url: string | URL | Request) => {
    const value = String(url)
    if (value.startsWith('https://raw.githubusercontent.com/googlefonts/noto-emoji/')) {
      return routes.emojiStatus ? new Response('', { status: routes.emojiStatus }) : svg()
    }
    if (value.startsWith('https://raw.githubusercontent.com/mulberrysymbols/')) return svg()
    if (value.startsWith('https://upload.wikimedia.org/')) return jpeg()
    if (value.startsWith('https://en.wikipedia.org/') || value.startsWith('https://zh.wikipedia.org/')) {
      if (routes.wikiOffline) throw new TypeError('fetch failed')
      if (value.startsWith('https://zh.wikipedia.org/')) return Response.json(routes.wikiVariant ?? {})
      if (value.includes('prop=imageinfo')) return Response.json(routes.wikiInfo ?? {})
      return Response.json(routes.wikiPage ?? { query: { pages: [{ title: 'X', missing: true }] } })
    }
    throw new Error(`unexpected URL: ${value}`)
  })
}

const urls = (fn: ReturnType<typeof routed>): string[] => fn.mock.calls.map(([url]) => String(url))

describe('VocabVisuals 选图', () => {
  it('手工表里的常见词用 Noto 图标，第二次命中不再联网', async () => {
    const fetchFn = routed()
    const visuals = cache(fetchFn)
    const request = { text: 'apple', translation: 'n. 苹果', sentence: 'I ate an apple.' }

    const first = await visuals.get(request)
    const second = await visuals.get(request)

    expect(first).toMatchObject({ source: 'noto', emoji: '🍎', license: 'Apache 2.0' })
    expect(first?.imageDataUrl).toMatch(/^data:image\/svg\+xml;base64,/)
    expect(second?.id).toBe(first?.id)
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(visuals.sizeBytes).toBeGreaterThan(0)
  })

  it('同一个词换了例句也共用一张图', async () => {
    const fetchFn = routed()
    const visuals = cache(fetchFn)
    await visuals.get({ text: 'apple', translation: 'n. 苹果', sentence: 'one' })
    await visuals.get({ text: 'apple', translation: 'n. 苹果', sentence: 'two' })
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('CLDR 关键词 + 中文释义核对：ladder 配 🪜', async () => {
    const result = await cache(routed()).get({ text: 'ladder', translation: 'n. 梯, 梯状物', sentence: '' })
    expect(result).toMatchObject({ source: 'noto', emoji: '🪜' })
  })

  it('emoji 图标下载失败时仍返回系统 emoji 字符', async () => {
    const result = await cache(routed({ emojiStatus: 503 })).get({ text: 'apple', translation: 'n. 苹果', sentence: '' })
    expect(result).toMatchObject({ source: 'noto', emoji: '🍎' })
    expect(result?.imageDataUrl).toBeUndefined()
  })

  it('emoji 对不上释义时改用 Mulberry 符号（whisper 不配“叹气脸”）', async () => {
    const fetchFn = routed()
    const result = await cache(fetchFn).get({ text: 'whisper', translation: 'n. 耳语; vi. 耳语; vt. 低声说', sentence: '' })
    expect(result).toMatchObject({ source: 'mulberry', id: 'whisper_,_to', license: 'CC BY-SA 4.0' })
    expect(result?.imageDataUrl).toMatch(/^data:image\/svg\+xml;base64,/)
    expect(urls(fetchFn)).toEqual([expect.stringMatching(/\/EN\/whisper_%2C_to\.svg$/)])
  })

  it('具体名词用维基百科首图：中文词条名转简体后与释义一致', async () => {
    const fetchFn = routed({ wikiPage: WIKI.page('腳手架'), wikiVariant: WIKI.variant('脚手架'), wikiInfo: WIKI.info })
    const result = await cache(fetchFn).get({ text: 'scaffold', translation: 'n. 脚手架, 绞刑台; [化] 脚手架', sentence: '' })

    expect(result).toMatchObject({
      source: 'wikipedia',
      id: '192232',
      alt: '脚手架',
      creator: 'Example Author',
      license: 'CC BY-SA 4.0',
      sourceUrl: 'https://commons.wikimedia.org/wiki/File:Scaffold.jpg'
    })
    expect(result?.imageDataUrl).toBe('data:image/jpeg;base64,AQIDBA==')
    expect(urls(fetchFn)).toContain('https://upload.wikimedia.org/scaffold.jpg')
  })

  it('维基百科词条的中文名和释义对不上：不配图，7 天内不再查', async () => {
    vi.useFakeTimers()
    try {
      const fetchFn = routed({ wikiPage: WIKI.page('银行'), wikiVariant: WIKI.variant('银行'), wikiInfo: WIKI.info })
      const visuals = cache(fetchFn)
      const request = { text: 'bankside', translation: 'n. 河岸, 堤', sentence: '' }
      expect(await visuals.get(request)).toBeNull()
      expect(urls(fetchFn).some((u) => u.includes('prop=imageinfo'))).toBe(false)
      const calls = fetchFn.mock.calls.length
      vi.setSystemTime(Date.now() + 6 * 86_400_000)
      expect(await visuals.get(request)).toBeNull()
      expect(fetchFn.mock.calls.length).toBe(calls)
    } finally {
      vi.useRealTimers()
    }
  })

  it('同时要查的词合成一次维基请求（一个词三次请求很快会被限流）', async () => {
    const page = {
      query: {
        normalized: [
          { from: 'scaffold', to: 'Scaffold' },
          { from: 'inflation', to: 'Inflation' }
        ],
        redirects: [{ from: 'Scaffold', to: 'Scaffolding' }],
        pages: [
          { pageid: 192232, title: 'Scaffolding', pageimage: 'Scaffold.jpg', langlinks: [{ lang: 'zh', title: '腳手架' }] },
          { pageid: 7, title: 'Inflation', pageimage: 'Scaffold.jpg', langlinks: [{ lang: 'zh', title: '通货膨胀' }] }
        ]
      }
    }
    const fetchFn = routed({ wikiPage: page, wikiVariant: WIKI.variant('脚手架'), wikiInfo: WIKI.info })
    const visuals = cache(fetchFn)
    const [scaffold, inflation] = await Promise.all([
      visuals.get({ text: 'scaffold', translation: 'n. 脚手架', sentence: '' }),
      visuals.get({ text: 'inflation', translation: 'n. 通货膨胀', sentence: '' })
    ])
    expect(scaffold).toMatchObject({ source: 'wikipedia', id: '192232', alt: '脚手架' })
    expect(inflation).toMatchObject({ source: 'wikipedia', id: '7', alt: '通货膨胀' })
    const pageCalls = urls(fetchFn).filter((u) => u.startsWith('https://en.wikipedia.org/') && !u.includes('prop=imageinfo'))
    expect(pageCalls).toHaveLength(1)
    expect(new URL(pageCalls[0]).searchParams.get('titles')).toBe('scaffold|inflation')
  })

  it('维基百科一直限流（429）：算请求失败，半小时后再查', async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('wikipedia.org/')) return new Response('slow down', { status: 429, headers: { 'retry-after': '3' } })
      throw new Error(`unexpected URL: ${String(url)}`)
    })
    const dir = tempDir()
    expect(await cache(fetchFn, undefined, dir).get({ text: 'scaffold', translation: 'n. 脚手架', sentence: '' })).toBeNull()
    // 首次 + 两次重试
    expect(fetchFn).toHaveBeenCalledTimes(3)
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
    const entry = Object.values(manifest.entries as Record<string, { retryAt: number }>)[0]
    expect(entry.retryAt - Date.now()).toBeLessThanOrEqual(30 * 60_000)
  })

  it('抽象动词（hesitate）不配图，也不联网', async () => {
    const fetchFn = routed()
    expect(await cache(fetchFn).get({ text: 'hesitate', translation: 'vi. 犹豫, 迟疑', sentence: '' })).toBeNull()
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('维基百科请求失败只冷却半小时，之后重新查', async () => {
    vi.useFakeTimers()
    try {
      const fetchFn = routed({ wikiOffline: true })
      const visuals = cache(fetchFn)
      const request = { text: 'scaffold', translation: 'n. 脚手架', sentence: '' }
      expect(await visuals.get(request)).toBeNull()
      const calls = fetchFn.mock.calls.length
      expect(await visuals.get(request)).toBeNull()
      expect(fetchFn.mock.calls.length).toBe(calls)
      vi.setSystemTime(Date.now() + 31 * 60_000)
      await visuals.get(request)
      expect(fetchFn.mock.calls.length).toBeGreaterThan(calls)
    } finally {
      vi.useRealTimers()
    }
  })

  it('换一张：拒绝当前图；候选都换过一轮后显示无图，再换从头开始', async () => {
    const visuals = cache(routed())
    const request = { text: 'ladder', translation: 'n. 梯, 梯状物', sentence: '' }

    expect((await visuals.get(request))?.emoji).toBe('🪜')
    expect(await visuals.get(request, true)).toBeNull()
    expect((await visuals.get(request, true))?.emoji).toBe('🪜')
  })

  it('按实际图片字节执行 LRU，缓存不会超过设定上限', async () => {
    const visuals = cache(routed({ wikiPage: WIKI.page('脚手架'), wikiVariant: WIKI.variant('脚手架'), wikiInfo: WIKI.info }), 5)
    await visuals.get({ text: 'scaffold', translation: 'n. 脚手架', sentence: '' })
    await visuals.get({ text: 'scaffolding', translation: 'n. 脚手架', sentence: '' })
    expect(visuals.sizeBytes).toBe(4)
  })
})

describe('旧版缓存', () => {
  let dir: string
  beforeEach(() => {
    dir = tempDir()
  })

  it('照片库时代的旧清单和图片在启动时整体删除', async () => {
    const images = path.join(dir, 'images')
    fs.mkdirSync(images, { recursive: true })
    fs.writeFileSync(path.join(images, 'old.img'), 'old photo')
    fs.writeFileSync(
      path.join(dir, 'manifest.json'),
      JSON.stringify({ abc: { visual: { source: 'openverse', id: 'x', alt: 'x', fileName: 'old.img', mime: 'image/jpeg', bytes: 9 }, touchedAt: 1 } })
    )

    const visuals = cache(routed(), undefined, dir)

    expect(visuals.sizeBytes).toBe(0)
    expect(fs.existsSync(path.join(images, 'old.img'))).toBe(false)
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))).toEqual({ version: 5, entries: {} })
  })

  it('人工 emoji 表没核对释义的 v3 清单也整体删除，按新规则重选', async () => {
    const images = path.join(dir, 'images')
    fs.mkdirSync(images, { recursive: true })
    fs.writeFileSync(path.join(images, 'man.svg'), '<svg/>')
    fs.writeFileSync(
      path.join(dir, 'manifest.json'),
      JSON.stringify({
        version: 3,
        entries: { k: { visual: { source: 'noto', id: '1f468', alt: 'man', fileName: 'man.svg', mime: 'image/svg+xml', bytes: 6 }, touchedAt: 1 } }
      })
    )
    const fetchFn = routed()

    const visuals = cache(fetchFn, undefined, dir)
    expect(fs.existsSync(path.join(images, 'man.svg'))).toBe(false)
    expect(await visuals.get({ text: 'man', translation: 'a. 有人驾驶的, 有人操纵的', sentence: '' })).toBeNull()
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('新版清单重启后仍能命中，不再联网', async () => {
    await cache(routed(), undefined, dir).get({ text: 'apple', translation: 'n. 苹果', sentence: '' })
    const fetchFn = routed()
    const result = await cache(fetchFn, undefined, dir).get({ text: 'apple', translation: 'n. 苹果', sentence: '' })
    expect(result?.imageDataUrl).toMatch(/^data:image\/svg\+xml/)
    expect(fetchFn).not.toHaveBeenCalled()
  })
})
