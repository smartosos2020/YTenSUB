import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { EXTRACT_SCRIPT, extractBody } from '../src/shared/extract'

type Result = Record<string, unknown>

function run(script: string, opts: { fetch: () => Promise<unknown>; page?: unknown; search?: string; pathname?: string }) {
  return runInNewContext(script, {
    URLSearchParams,
    location: { search: opts.search ?? '?v=abcdefghijk', pathname: opts.pathname ?? '/watch' },
    document: {
      title: 'doc title',
      querySelector: (sel: string) => (sel === '#avatar img' ? { src: 'https://yt3.example/avatar.jpg' } : null)
    },
    fetch: opts.fetch,
    window: { ytInitialPlayerResponse: opts.page }
  }) as Promise<Result>
}

const track = (languageCode: string, baseUrl: string, kind?: string) => ({ languageCode, baseUrl, kind })

describe('共享提取脚本 EXTRACT_SCRIPT（桌面端直接执行）', () => {
  it('innertube 成功：视频信息、分类、头像与字幕轨选择', async () => {
    let body: { videoId?: string; context?: { client?: { clientName?: string } } } = {}
    let credentials: string | undefined
    const res = await run(EXTRACT_SCRIPT, {
      fetch: async (...args: unknown[]) => {
        const init = args[1] as { body: string; credentials: string }
        body = JSON.parse(init.body)
        credentials = init.credentials
        return {
          json: async () => ({
            videoDetails: { videoId: 'abcdefghijk', title: 'T', author: 'A', lengthSeconds: '125' },
            microformat: { playerMicroformatRenderer: { category: 'Education' } },
            captions: {
              playerCaptionsTracklistRenderer: {
                captionTracks: [
                  track('en', 'en-asr', 'asr'),
                  track('en-US', 'en-manual'),
                  track('zh-Hant', 'zh-hant'),
                  track('zh-Hans', 'zh-hans-asr', 'asr'),
                  track('zh_CN', 'zh-cn')
                ]
              }
            }
          })
        }
      }
    })
    expect(body.videoId).toBe('abcdefghijk')
    expect(body.context?.client?.clientName).toBe('ANDROID')
    expect(credentials).toBe('omit')
    expect(res).toEqual({
      ok: true,
      videoId: 'abcdefghijk',
      title: 'T',
      channel: 'A',
      duration: 125,
      channelAvatar: 'https://yt3.example/avatar.jpg',
      ytCategory: 'Education',
      hasCaptions: true,
      enBaseUrl: 'en-manual', // 人工英文轨优先
      zhBaseUrl: 'zh-cn' // 人工 > 自动；简体（Hans/CN/SG）优先
    })
  })

  it('只有自动生成英文轨时退而用 asr；shorts 地址也能取到 videoId', async () => {
    const res = await run(EXTRACT_SCRIPT, {
      search: '',
      pathname: '/shorts/abcdefghijk',
      fetch: async () => ({
        json: async () => ({
          videoDetails: { videoId: 'abcdefghijk' },
          captions: { playerCaptionsTracklistRenderer: { captionTracks: [track('en', 'en-asr', 'asr')] } }
        })
      })
    })
    expect(res).toMatchObject({ ok: true, videoId: 'abcdefghijk', hasCaptions: true, enBaseUrl: 'en-asr', zhBaseUrl: null })
  })

  it('非视频页返回 no-video-id', async () => {
    const res = await run(EXTRACT_SCRIPT, { search: '', pathname: '/', fetch: async () => ({}) })
    expect(res).toEqual({ ok: false, reason: 'no-video-id' })
  })

  it('innertube 失败时用页面 player response 兜底视频信息（无字幕轨）', async () => {
    const res = await run(EXTRACT_SCRIPT, {
      fetch: async () => {
        throw new Error('net down')
      },
      page: {
        videoDetails: { videoId: 'abcdefghijk', title: 'Page T', author: 'Page A' },
        microformat: { playerMicroformatRenderer: { category: 'Music' } }
      }
    })
    expect(res).toMatchObject({
      ok: true,
      videoId: 'abcdefghijk',
      title: 'Page T',
      ytCategory: 'Music',
      hasCaptions: false,
      enBaseUrl: null
    })
  })
})

describe('extractBody({ pageFallback: false })（手机端用法）', () => {
  it('innertube 失败直接 ok:false，不读页面 player response', async () => {
    const script = `(async () => {${extractBody({ pageFallback: false })}})()`
    const res = await run(script, {
      fetch: async () => {
        throw new Error('net down')
      },
      page: { videoDetails: { videoId: 'abcdefghijk', title: 'stale' } }
    })
    expect(res).toMatchObject({ ok: false, reason: 'Error: net down' })
  })
})
