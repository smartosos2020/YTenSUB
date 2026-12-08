import AsyncStorage from '@react-native-async-storage/async-storage'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetVocabVisualForTests, vocabVisualGet } from '../src/lib/vocabVisual'
import { __resetAsyncStorage } from './mocks/async-storage'
import { __fs } from './mocks/file-system'

const MANIFEST_KEY = 'ytensub:vocab-visual-cache-v1'
/** 名词、非抽象后缀、不在内置 emoji 表里：会走 Openverse / Commons 搜索 */
const ITEM = { text: 'umbrella', translation: 'n. 伞', sentence: '' }

const OPENVERSE_HIT = {
  results: [{ id: 'ov1', title: 'Umbrella', thumbnail: 'https://api.openverse.org/v1/images/ov1/thumb/', license: 'cc0' }]
}
const OPENVERSE_EMPTY = { results: [] }
const COMMONS_HIT = {
  query: {
    pages: {
      '7': {
        pageid: 7,
        title: 'File:Umbrella.jpg',
        imageinfo: [{ thumburl: 'https://upload.wikimedia.org/umbrella.jpg', extmetadata: { LicenseShortName: { value: 'CC0' } } }]
      }
    }
  }
}
const COMMONS_EMPTY = {}

interface Route {
  status?: number
  body?: unknown
  delayMs?: number
  /** 模拟断网：fetch 直接 reject */
  offline?: boolean
}

function stubFetch(routes: { openverse: Route; commons: Route }): ReturnType<typeof vi.fn> {
  const fn = vi.fn((url: string, init: RequestInit = {}) => {
    const route = url.startsWith('https://api.openverse.org/') ? routes.openverse : routes.commons
    return new Promise<Response>((resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      const respond = (): void => {
        if (route.offline) reject(new TypeError('Network request failed'))
        else resolve(new Response(JSON.stringify(route.body ?? {}), { status: route.status ?? 200 }))
      }
      if (route.delayMs) setTimeout(respond, route.delayMs)
      else respond()
    })
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

const isCommons = (url: unknown): boolean => String(url).startsWith('https://commons.wikimedia.org/')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-08T12:00:00Z'))
  __resetAsyncStorage()
  __fs.reset()
  __resetVocabVisualForTests()
  __fs.onDownload = () => ({ status: 200, mimeType: 'image/jpeg', body: 'JPEG' })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('vocabVisualGet 单词配图', () => {
  it('Commons 搜索和图片下载都带明确的 User-Agent（Wikimedia 对 okhttp 默认 UA 一律 403）', async () => {
    const fetchMock = stubFetch({ openverse: { body: OPENVERSE_EMPTY }, commons: { body: COMMONS_HIT } })
    const visual = await vocabVisualGet(ITEM)
    expect(visual?.source).toBe('wikimedia')
    expect(visual?.uri).toBeTruthy()
    const commonsCall = fetchMock.mock.calls.find(([url]) => isCommons(url))
    expect(new Headers((commonsCall?.[1] as RequestInit | undefined)?.headers).get('User-Agent')).toMatch(/^YTenSUB\//)
    expect(__fs.downloads).toEqual([
      { url: 'https://upload.wikimedia.org/umbrella.jpg', headers: { 'User-Agent': expect.stringMatching(/^YTenSUB\//) } }
    ])
  })

  it('Openverse 冷查询约 15 秒才返回：仍能等到，并优先采用 Openverse', async () => {
    stubFetch({ openverse: { body: OPENVERSE_HIT, delayMs: 15_000 }, commons: { body: COMMONS_HIT } })
    const pending = vocabVisualGet(ITEM)
    await vi.advanceTimersByTimeAsync(15_000)
    expect((await pending)?.source).toBe('openverse')
  })

  it('Openverse 还没返回时 Commons 搜索已同时发出', async () => {
    const fetchMock = stubFetch({ openverse: { body: OPENVERSE_EMPTY, delayMs: 15_000 }, commons: { body: COMMONS_HIT } })
    const pending = vocabVisualGet(ITEM)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fetchMock.mock.calls.some(([url]) => isCommons(url))).toBe(true)
    await vi.advanceTimersByTimeAsync(15_000)
    expect((await pending)?.source).toBe('wikimedia')
  })

  it('搜索请求失败（断网 / 5xx）只短暂记为无图：冷却期内不重搜，半小时后重新搜索', async () => {
    const fetchMock = stubFetch({ openverse: { offline: true }, commons: { status: 503 } })
    expect(await vocabVisualGet(ITEM)).toBeNull()
    const calls = fetchMock.mock.calls.length
    expect(await vocabVisualGet(ITEM)).toBeNull()
    expect(fetchMock.mock.calls.length).toBe(calls)
    vi.setSystemTime(Date.now() + 31 * 60_000)
    await vocabVisualGet(ITEM)
    expect(fetchMock.mock.calls.length).toBeGreaterThan(calls)
  })

  it('两个来源都确实没有结果：记 7 天无图，期间不再搜索', async () => {
    const fetchMock = stubFetch({ openverse: { body: OPENVERSE_EMPTY }, commons: { body: COMMONS_EMPTY } })
    expect(await vocabVisualGet(ITEM)).toBeNull()
    const calls = fetchMock.mock.calls.length
    vi.setSystemTime(Date.now() + 6 * 86_400_000)
    expect(await vocabVisualGet(ITEM)).toBeNull()
    expect(fetchMock.mock.calls.length).toBe(calls)
  })

  it('旧版本写下的 failedUntil 无图记录不再生效（旧版把网络失败也记了 7 天）', async () => {
    stubFetch({ openverse: { body: OPENVERSE_EMPTY }, commons: { body: COMMONS_EMPTY } })
    await vocabVisualGet(ITEM)
    const manifest = JSON.parse((await AsyncStorage.getItem(MANIFEST_KEY))!) as Record<string, Record<string, unknown>>
    for (const entry of Object.values(manifest)) {
      delete entry.retryAt
      entry.failedUntil = Date.now() + 7 * 86_400_000
    }
    await AsyncStorage.setItem(MANIFEST_KEY, JSON.stringify(manifest))
    __resetVocabVisualForTests()

    stubFetch({ openverse: { body: OPENVERSE_EMPTY }, commons: { body: COMMONS_HIT } })
    expect((await vocabVisualGet(ITEM))?.source).toBe('wikimedia')
  })
})
