import AsyncStorage from '@react-native-async-storage/async-storage'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetVocabVisualForTests, vocabVisualGet } from '../src/lib/vocabVisual'
import { __resetAsyncStorage } from './mocks/async-storage'
import { __fs } from './mocks/file-system'

const CACHE_DIR = 'file:///data/user/0/com.ytensub.mobile/cache/vocab-visuals/'
const SCAFFOLD = { text: 'scaffold', translation: 'n. 脚手架, 绞刑台; [化] 脚手架', sentence: '' }

/** 维基百科三步：词条（首图 + 中文版）→ 中文名转简体 → 图片授权信息 */
const WIKI_PAGE = {
  query: { pages: [{ pageid: 192232, title: 'Scaffolding', pageimage: 'Scaffold.jpg', langlinks: [{ lang: 'zh', title: '腳手架' }] }] }
}
const WIKI_VARIANT = { query: { pages: [{ varianttitles: { 'zh-cn': '脚手架' } }] } }
const WIKI_INFO = {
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

interface Wiki {
  page?: unknown
  /** 模拟断网：fetch 直接 reject */
  offline?: boolean
}

function stubFetch(wiki: Wiki = {}): ReturnType<typeof vi.fn> {
  const fn = vi.fn(async (url: string) => {
    if (wiki.offline) throw new TypeError('Network request failed')
    const body = url.startsWith('https://zh.wikipedia.org/')
      ? WIKI_VARIANT
      : url.includes('prop=imageinfo')
        ? WIKI_INFO
        : (wiki.page ?? { query: { pages: [{ title: 'X', missing: true }] } })
    return new Response(JSON.stringify(body), { status: 200 })
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-09T12:00:00Z'))
  __resetAsyncStorage()
  __fs.reset()
  __resetVocabVisualForTests()
  __fs.onDownload = (url) => {
    if (url.includes('/noto-emoji/')) return { status: 200, mimeType: 'image/png', body: 'PNG' }
    if (url.includes('/mulberry-symbols/')) return { status: 200, mimeType: 'image/svg+xml', body: '<svg/>' }
    return { status: 200, mimeType: 'image/jpeg', body: 'JPEG' }
  }
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('vocabVisualGet 单词配图', () => {
  it('常见词用 Noto 的 PNG 图标（RN 的 Image 能直接显示）', async () => {
    const fetchMock = stubFetch()
    const visual = await vocabVisualGet({ text: 'apple', translation: 'n. 苹果', sentence: '' })
    expect(visual).toMatchObject({ source: 'noto', emoji: '🍎' })
    expect(visual?.svg).toBeUndefined()
    expect(__fs.downloads[0]?.url).toMatch(/\/2D\/png\/128\/emoji_u1f34e\.png$/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('emoji 对不上释义时用 Mulberry 符号，标记为 SVG', async () => {
    stubFetch()
    const visual = await vocabVisualGet({ text: 'whisper', translation: 'n. 耳语; vi. 耳语; vt. 低声说', sentence: '' })
    expect(visual).toMatchObject({ source: 'mulberry', id: 'whisper_,_to', svg: true, license: 'CC BY-SA 4.0' })
    expect(visual?.uri).toBeTruthy()
  })

  it('维基百科查询和图片下载都带明确的 User-Agent（Wikimedia 对 okhttp 默认 UA 一律 403）', async () => {
    const fetchMock = stubFetch({ page: WIKI_PAGE })
    const visual = await vocabVisualGet(SCAFFOLD)
    expect(visual).toMatchObject({ source: 'wikipedia', id: '192232', alt: '脚手架', license: 'CC BY-SA 4.0' })
    for (const [, init] of fetchMock.mock.calls) {
      expect(new Headers((init as RequestInit | undefined)?.headers).get('User-Agent')).toMatch(/^YTenSUB\//)
    }
    expect(__fs.downloads).toEqual([
      { url: 'https://upload.wikimedia.org/scaffold.jpg', headers: { 'User-Agent': expect.stringMatching(/^YTenSUB\//) } }
    ])
  })

  it('抽象动词不配图，也不联网', async () => {
    const fetchMock = stubFetch()
    expect(await vocabVisualGet({ text: 'hesitate', translation: 'vi. 犹豫, 迟疑', sentence: '' })).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(__fs.downloads).toEqual([])
  })

  it('请求失败（断网）只短暂记为无图：冷却期内不重查，半小时后重新查', async () => {
    const fetchMock = stubFetch({ offline: true })
    expect(await vocabVisualGet(SCAFFOLD)).toBeNull()
    const calls = fetchMock.mock.calls.length
    expect(await vocabVisualGet(SCAFFOLD)).toBeNull()
    expect(fetchMock.mock.calls.length).toBe(calls)
    vi.setSystemTime(Date.now() + 31 * 60_000)
    await vocabVisualGet(SCAFFOLD)
    expect(fetchMock.mock.calls.length).toBeGreaterThan(calls)
  })

  it('维基百科限流（429）：重试两次仍不行就算请求失败，半小时后重新查', async () => {
    const fetchMock = vi.fn(async () => new Response('slow down', { status: 429, headers: { 'retry-after': '3' } }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await vocabVisualGet(SCAFFOLD)).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(await vocabVisualGet(SCAFFOLD)).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    vi.setSystemTime(Date.now() + 31 * 60_000)
    await vocabVisualGet(SCAFFOLD)
    expect(fetchMock.mock.calls.length).toBeGreaterThan(3)
  })

  it('同时要查的词合成一次维基请求', async () => {
    const fetchMock = stubFetch()
    await Promise.all([
      vocabVisualGet(SCAFFOLD),
      vocabVisualGet({ text: 'inflation', translation: 'n. 通货膨胀', sentence: '' })
    ])
    const pageCalls = fetchMock.mock.calls.map(([url]) => String(url)).filter((u) => u.startsWith('https://en.wikipedia.org/'))
    expect(pageCalls).toHaveLength(1)
    expect(new URL(pageCalls[0]).searchParams.get('titles')).toBe('scaffold|inflation')
  })

  it('确实没有可用图片：记 7 天无图，期间不再查', async () => {
    const fetchMock = stubFetch()
    expect(await vocabVisualGet(SCAFFOLD)).toBeNull()
    const calls = fetchMock.mock.calls.length
    vi.setSystemTime(Date.now() + 6 * 86_400_000)
    expect(await vocabVisualGet(SCAFFOLD)).toBeNull()
    expect(fetchMock.mock.calls.length).toBe(calls)
  })

  it('换一张：候选都换过一轮后显示无图，再换从头开始', async () => {
    stubFetch()
    const item = { text: 'ladder', translation: 'n. 梯, 梯状物', sentence: '' }
    expect((await vocabVisualGet(item))?.emoji).toBe('🪜')
    expect(await vocabVisualGet(item, true)).toBeNull()
    expect((await vocabVisualGet(item, true))?.emoji).toBe('🪜')
  })

  it('照片库时代的 v1 旧缓存：删掉图片文件和清单', async () => {
    const oldFile = `${CACHE_DIR}old-photo.img`
    __fs.files.set(oldFile, 'JPEG')
    await AsyncStorage.setItem(
      'ytensub:vocab-visual-cache-v1',
      JSON.stringify({ k: { source: 'openverse', id: 'x', alt: 'x', fileName: 'old-photo.img', bytes: 4, touchedAt: 1 } })
    )
    stubFetch()
    await vocabVisualGet({ text: 'apple', translation: 'n. 苹果', sentence: '' })
    expect(__fs.files.has(oldFile)).toBe(false)
    expect(await AsyncStorage.getItem('ytensub:vocab-visual-cache-v1')).toBeNull()
    expect(await AsyncStorage.getItem('ytensub:vocab-visual-cache-v3')).not.toBeNull()
  })

  it('规则更新后的 v2 缓存（人工表没核对释义）：删掉图片文件和清单，按新规则重选', async () => {
    const oldFile = `${CACHE_DIR}man.png`
    __fs.files.set(oldFile, 'PNG')
    await AsyncStorage.setItem(
      'ytensub:vocab-visual-cache-v2',
      JSON.stringify({
        k: { visual: { source: 'noto', id: '1f468', alt: 'man', fileName: 'man.png', bytes: 3 }, touchedAt: 1 },
        n: { retryAt: Date.now() + 86_400_000, touchedAt: 1 }
      })
    )
    const fetchMock = stubFetch()
    // man 存的是 manned 的释义：不再配 👨，也不查维基百科（只有形容词释义）
    expect(await vocabVisualGet({ text: 'man', translation: 'a. 有人驾驶的, 有人操纵的', sentence: '' })).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(__fs.files.has(oldFile)).toBe(false)
    expect(await AsyncStorage.getItem('ytensub:vocab-visual-cache-v2')).toBeNull()
  })
})
