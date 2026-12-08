import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VocabVisuals, isLikelyConcreteNoun } from '../src/main/vocab-visuals'

const dirs: string[] = []

function cache(fetchFn: typeof fetch, maxBytes?: number): VocabVisuals {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytensub-visual-test-'))
  dirs.push(dir)
  return new VocabVisuals(
    path.join(dir, 'manifest.json'),
    path.join(dir, 'images'),
    fetchFn,
    maxBytes
  )
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('VocabVisuals', () => {
  it('无 LLM 时跳过典型抽象名词，保留具体名词', () => {
    expect(isLikelyConcreteNoun('apple', 'n. 苹果')).toBe(true)
    expect(isLikelyConcreteNoun('accountability', 'n. 责任；问责')).toBe(false)
    expect(isLikelyConcreteNoun('happiness', 'n. 幸福')).toBe(false)
  })

  it('高频概念优先缓存 Noto SVG，第二次命中不再联网', async () => {
    const fetchFn = vi.fn(async () =>
      new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', {
        headers: { 'content-type': 'image/svg+xml' }
      })
    )
    const visuals = cache(fetchFn)
    const queryFactory = vi.fn(async () => 'should not run')
    const request = { text: 'apple', translation: 'n. 苹果', sentence: 'I ate an apple.' }

    const first = await visuals.get(request, queryFactory)
    const second = await visuals.get(request, queryFactory)

    expect(first?.source).toBe('noto')
    expect(first?.imageDataUrl).toMatch(/^data:image\/svg\+xml;base64,/)
    expect(second?.id).toBe(first?.id)
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(queryFactory).not.toHaveBeenCalled()
    expect(visuals.sizeBytes).toBeGreaterThan(0)
  })

  it('未命中 Emoji 时查询 Openverse，并过滤不安全候选', async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      const value = String(url)
      if (value.startsWith('https://api.openverse.org/')) {
        return Response.json({
          results: [
            { id: 'bad', title: 'sexual quasar', thumbnail: 'https://img.test/bad.jpg', license: 'by' },
            {
              id: 'good',
              title: 'Quasar illustration',
              thumbnail: 'https://img.test/good.jpg',
              creator: 'Example Artist',
              license: 'cc0',
              foreign_landing_url: 'https://example.test/work'
            }
          ]
        })
      }
      if (value.startsWith('https://commons.wikimedia.org/')) return Response.json({})
      if (value === 'https://img.test/good.jpg') {
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          headers: { 'content-type': 'image/jpeg' }
        })
      }
      throw new Error(`unexpected URL: ${value}`)
    })
    const visuals = cache(fetchFn)
    const result = await visuals.get(
      { text: 'quasar', translation: 'n. 类星体', sentence: 'A quasar is extremely bright.' },
      async () => 'quasar'
    )

    expect(result).toMatchObject({ source: 'openverse', id: 'good', creator: 'Example Artist' })
    expect(result?.imageDataUrl).toBe('data:image/jpeg;base64,AQIDBA==')
    expect(fetchFn.mock.calls.map(([url]) => String(url))).not.toContain('https://img.test/bad.jpg')
  })

  it('Openverse 没有结果时回退 Wikimedia Commons', async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      const value = String(url)
      if (value.startsWith('https://api.openverse.org/')) return Response.json({ results: [] })
      if (value.startsWith('https://commons.wikimedia.org/')) {
        return Response.json({
          query: {
            pages: {
              '42': {
                pageid: 42,
                title: 'File:Quasar.jpg',
                imageinfo: [{
                  thumburl: 'https://upload.wikimedia.test/quasar.jpg',
                  descriptionurl: 'https://commons.wikimedia.org/wiki/File:Quasar.jpg',
                  extmetadata: {
                    LicenseShortName: { value: 'CC BY 4.0' },
                    Artist: { value: 'Example Author' }
                  }
                }]
              }
            }
          }
        })
      }
      if (value === 'https://upload.wikimedia.test/quasar.jpg') {
        return new Response(new Uint8Array([5, 6, 7]), { headers: { 'content-type': 'image/jpeg' } })
      }
      throw new Error(`unexpected URL: ${value}`)
    })
    const visuals = cache(fetchFn)
    const result = await visuals.get(
      { text: 'quasar', translation: 'n. 类星体', sentence: 'A distant quasar.' },
      async () => 'quasar'
    )

    expect(result).toMatchObject({ source: 'wikimedia', id: '42', license: 'CC BY 4.0' })
    expect(fetchFn).toHaveBeenCalledTimes(3)
  })

  it('换图会拒绝当前候选并选择下一张', async () => {
    const search = {
      results: [
        { id: 'one', title: 'Nebula one', thumbnail: 'https://img.test/one.jpg', license: 'cc0' },
        { id: 'two', title: 'Nebula two', thumbnail: 'https://img.test/two.jpg', license: 'cc0' }
      ]
    }
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      const value = String(url)
      if (value.startsWith('https://api.openverse.org/')) return Response.json(search)
      return new Response(new Uint8Array([9, 8, 7]), { headers: { 'content-type': 'image/jpeg' } })
    })
    const visuals = cache(fetchFn)
    const request = { text: 'nebula', translation: 'n. 星云', sentence: 'The nebula glowed.' }

    const first = await visuals.get(request, async () => 'nebula')
    const next = await visuals.get(request, async () => 'nebula', true)

    expect(first?.id).toBe('one')
    expect(next?.id).toBe('two')
  })

  it('按实际图片字节执行 LRU，缓存不会超过设定上限', async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request) => {
      const value = String(url)
      if (value.startsWith('https://api.openverse.org/')) {
        const query = new URL(value).searchParams.get('q')
        return Response.json({
          results: [{ id: query, title: query, thumbnail: `https://img.test/${query}.jpg`, license: 'cc0' }]
        })
      }
      return new Response(new Uint8Array([1, 2, 3, 4]), { headers: { 'content-type': 'image/jpeg' } })
    })
    const visuals = cache(fetchFn, 5)

    await visuals.get(
      { text: 'quasar', translation: 'n. 类星体', sentence: 'A quasar.' },
      async () => 'quasar'
    )
    await visuals.get(
      { text: 'nebula', translation: 'n. 星云', sentence: 'A nebula.' },
      async () => 'nebula'
    )

    expect(visuals.sizeBytes).toBe(4)
  })

  describe('网络慢或失败', () => {
    const request = { text: 'umbrella', translation: 'n. 伞', sentence: '' }
    const OPENVERSE_HIT = {
      results: [{ id: 'ov1', title: 'Umbrella', thumbnail: 'https://img.test/ov1.jpg', license: 'cc0' }]
    }
    const COMMONS_HIT = {
      query: {
        pages: {
          '7': {
            pageid: 7,
            title: 'File:Umbrella.jpg',
            imageinfo: [{ thumburl: 'https://img.test/c7.jpg', extmetadata: { LicenseShortName: { value: 'CC0' } } }]
          }
        }
      }
    }
    interface Route {
      body?: unknown
      status?: number
      delayMs?: number
      /** 模拟断网：fetch 直接 reject */
      offline?: boolean
    }
    const isCommons = (url: unknown): boolean => String(url).startsWith('https://commons.wikimedia.org/')

    function routed(routes: { openverse: Route; commons: Route }) {
      return vi.fn((url: string | URL | Request, init?: RequestInit) => {
        const value = String(url)
        if (value.startsWith('https://img.test/')) {
          return Promise.resolve(new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } }))
        }
        const route = value.startsWith('https://api.openverse.org/') ? routes.openverse : routes.commons
        return new Promise<Response>((resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
          const respond = (): void => {
            if (route.offline) reject(new TypeError('fetch failed'))
            else resolve(Response.json(route.body ?? {}, { status: route.status ?? 200 }))
          }
          if (route.delayMs) setTimeout(respond, route.delayMs)
          else respond()
        })
      })
    }

    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-12-08T12:00:00Z'))
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('Openverse 冷查询约 15 秒才返回：仍能等到，并优先采用 Openverse', async () => {
      const visuals = cache(routed({ openverse: { body: OPENVERSE_HIT, delayMs: 15_000 }, commons: { body: COMMONS_HIT } }))
      const pending = visuals.get(request, async () => 'umbrella')
      await vi.advanceTimersByTimeAsync(15_000)
      expect((await pending)?.source).toBe('openverse')
    })

    it('Openverse 还没返回时 Commons 搜索已同时发出', async () => {
      const fetchFn = routed({ openverse: { body: { results: [] }, delayMs: 15_000 }, commons: { body: COMMONS_HIT } })
      const visuals = cache(fetchFn)
      const pending = visuals.get(request, async () => 'umbrella')
      await vi.advanceTimersByTimeAsync(1_000)
      expect(fetchFn.mock.calls.some(([url]) => isCommons(url))).toBe(true)
      await vi.advanceTimersByTimeAsync(15_000)
      expect((await pending)?.source).toBe('wikimedia')
    })

    it('搜索请求失败（断网 / 5xx）只短暂记为无图：冷却期内不重搜，半小时后重新搜索', async () => {
      const fetchFn = routed({ openverse: { offline: true }, commons: { status: 503 } })
      const visuals = cache(fetchFn)
      expect(await visuals.get(request, async () => 'umbrella')).toBeNull()
      const calls = fetchFn.mock.calls.length
      expect(await visuals.get(request, async () => 'umbrella')).toBeNull()
      expect(fetchFn.mock.calls.length).toBe(calls)
      vi.setSystemTime(Date.now() + 31 * 60_000)
      await visuals.get(request, async () => 'umbrella')
      expect(fetchFn.mock.calls.length).toBeGreaterThan(calls)
    })

    it('两个来源都确实没有结果：记 7 天无图，期间不再搜索', async () => {
      const fetchFn = routed({ openverse: { body: { results: [] } }, commons: { body: {} } })
      const visuals = cache(fetchFn)
      expect(await visuals.get(request, async () => 'umbrella')).toBeNull()
      const calls = fetchFn.mock.calls.length
      vi.setSystemTime(Date.now() + 6 * 86_400_000)
      expect(await visuals.get(request, async () => 'umbrella')).toBeNull()
      expect(fetchFn.mock.calls.length).toBe(calls)
    })

    it('旧版本写下的 failedUntil 无图记录不再生效（旧版把网络失败也记了 7 天）', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytensub-visual-test-'))
      dirs.push(dir)
      const manifest = path.join(dir, 'manifest.json')
      const images = path.join(dir, 'images')
      await new VocabVisuals(manifest, images, routed({ openverse: { body: { results: [] } }, commons: { body: {} } }))
        .get(request, async () => 'umbrella')
      const raw = JSON.parse(fs.readFileSync(manifest, 'utf8')) as Record<string, Record<string, unknown>>
      for (const entry of Object.values(raw)) {
        delete entry.retryAt
        entry.failedUntil = Date.now() + 7 * 86_400_000
      }
      fs.writeFileSync(manifest, JSON.stringify(raw))

      const visuals = new VocabVisuals(manifest, images, routed({ openverse: { body: { results: [] } }, commons: { body: COMMONS_HIT } }))
      expect((await visuals.get(request, async () => 'umbrella'))?.source).toBe('wikimedia')
    })
  })
})
