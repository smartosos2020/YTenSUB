import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { probeScript } from '../src/lib/extract'

describe('probeScript rate', () => {
  it('tick 带上 video.playbackRate', () => {
    const posted: string[] = []
    let cb: (() => void) | null = null
    const video = { currentTime: 1, duration: 9, paused: false, ended: false, playbackRate: 1.25 }
    const win: Record<string, unknown> = { ReactNativeWebView: { postMessage: (m: string) => posted.push(m) } }
    runInNewContext(probeScript(false), {
      window: win,
      setInterval: (f: () => void) => { cb = f; return 1 },
      location: { pathname: '/watch', search: '?v=abcdefghijk', href: 'https://www.youtube.com/watch?v=abcdefghijk' },
      document: { querySelector: () => video, addEventListener: () => {} },
      URLSearchParams
    })
    cb!()
    expect(JSON.parse(posted[0]).rate).toBe(1.25)
  })
})
