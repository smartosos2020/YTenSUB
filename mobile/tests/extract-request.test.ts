import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { extractScript } from '../src/lib/extract'

type Posted = { kind: string; requestId: number; payload: Record<string, unknown> }

/** 最小页面上下文：提取主体（src/shared/extract.ts）会读 location / document / window */
function pageContext(fetchImpl: () => Promise<unknown>, extraWindow: Record<string, unknown> = {}) {
  const messages: Posted[] = []
  const ctx = {
    URLSearchParams,
    location: { search: '?v=abcdefghijk', pathname: '/watch' },
    document: { title: 'page title', querySelector: () => null },
    fetch: fetchImpl,
    window: {
      ...extraWindow,
      ReactNativeWebView: { postMessage: (raw: string) => messages.push(JSON.parse(raw)) }
    }
  }
  return { ctx, messages }
}

describe('WebView caption response correlation', () => {
  it('includes the request ID and target video on successful extraction', async () => {
    const { ctx, messages } = pageContext(async () => ({
      json: async () => ({
        videoDetails: { videoId: 'abcdefghijk', title: 'T', author: 'A' },
        captions: {
          playerCaptionsTracklistRenderer: {
            captionTracks: [
              { languageCode: 'en', kind: 'asr', baseUrl: 'https://www.youtube.com/api/timedtext?asr' },
              { languageCode: 'en', baseUrl: 'https://www.youtube.com/api/timedtext?en' }
            ]
          }
        }
      })
    }))
    await runInNewContext(extractScript(17), ctx)
    expect(messages[0].kind).toBe('extract')
    expect(messages[0].requestId).toBe(17)
    expect(messages[0].payload).toMatchObject({
      ok: true,
      videoId: 'abcdefghijk',
      title: 'T',
      channel: 'A',
      hasCaptions: true,
      // 人工英文轨优先于自动生成轨（共享提取规则）
      enBaseUrl: 'https://www.youtube.com/api/timedtext?en'
    })
  })

  it('preserves the request ID on failed extraction so an old failure can be ignored', async () => {
    const { ctx, messages } = pageContext(async () => {
      throw new Error('temporary network failure')
    })
    await runInNewContext(extractScript(18), ctx)
    expect(messages[0].requestId).toBe(18)
    expect(messages[0].payload.ok).toBe(false)
  })

  it('does not fall back to the page player response on mobile (failure goes to the retry path)', async () => {
    const { ctx, messages } = pageContext(
      async () => {
        throw new Error('temporary network failure')
      },
      { ytInitialPlayerResponse: { videoDetails: { videoId: 'abcdefghijk', title: 'stale' } } }
    )
    await runInNewContext(extractScript(19), ctx)
    expect(messages[0].requestId).toBe(19)
    expect(messages[0].payload.ok).toBe(false)
  })
})
