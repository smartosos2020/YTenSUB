import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import {
  isTrustedMessageSource,
  navigationDecision,
  parseBridgeMessage,
  sanitizeTimedTextUrl,
  watchUrl
} from '../src/lib/webview-bridge'
import { probeScript } from '../src/lib/extract'

const YT = 'https://www.youtube.com'
const tick = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ kind: 'tick', videoId: 'abcdefghijk', time: 12.5, duration: 100, paused: false, ...extra })

describe('消息来源校验', () => {
  it('只接受 https 的 youtube.com / *.youtube.com', () => {
    expect(isTrustedMessageSource('https://www.youtube.com')).toBe(true)
    expect(isTrustedMessageSource('https://m.youtube.com/watch?v=x')).toBe(true)
    expect(isTrustedMessageSource('https://youtube.com')).toBe(true)
    expect(isTrustedMessageSource('http://www.youtube.com')).toBe(false)
    expect(isTrustedMessageSource('https://googleads.g.doubleclick.net')).toBe(false)
    expect(isTrustedMessageSource('https://www.youtube.com.evil.example')).toBe(false)
    expect(isTrustedMessageSource('https://evilyoutube.com')).toBe(false)
    expect(isTrustedMessageSource('null')).toBe(false)
    expect(isTrustedMessageSource(undefined)).toBe(false)
  })

  it('不可信来源的合法消息也被丢弃', () => {
    expect(parseBridgeMessage('https://ads.example.com', tick())).toBeNull()
    expect(parseBridgeMessage(YT, tick())).not.toBeNull()
  })
})

describe('按 kind 校验形状', () => {
  it('tick：videoId 必须是 11 位；ended 透传；数值兜底', () => {
    expect(parseBridgeMessage(YT, tick())).toEqual({
      kind: 'tick', videoId: 'abcdefghijk', time: 12.5, duration: 100, paused: false, ended: false
    })
    expect(parseBridgeMessage(YT, tick({ videoId: null }))).toMatchObject({ videoId: null })
    expect(parseBridgeMessage(YT, tick({ videoId: '../cues/x' }))).toBeNull()
    expect(parseBridgeMessage(YT, tick({ videoId: 'abcdefghijkl' }))).toBeNull()
    expect(parseBridgeMessage(YT, tick({ ended: true, paused: true }))).toMatchObject({ ended: true, paused: true })
    expect(parseBridgeMessage(YT, tick({ time: 'NaN', paused: 'yes' }))).toMatchObject({ time: 0, paused: true })
  })

  it('extract：字幕地址只接受 https://www.youtube.com/api/timedtext', () => {
    const msg = (payload: Record<string, unknown>, requestId: unknown = 3) =>
      parseBridgeMessage(YT, JSON.stringify({ kind: 'extract', requestId, payload }))
    const good = 'https://www.youtube.com/api/timedtext?v=abcdefghijk&lang=en'
    const r = msg({ ok: true, videoId: 'abcdefghijk', title: 'T', channel: 'C', enBaseUrl: good, zhBaseUrl: 'http://192.168.1.1/x' })
    expect(r).toMatchObject({ kind: 'extract', requestId: 3, payload: { ok: true, enBaseUrl: good, zhBaseUrl: null } })
    expect(msg({ ok: true, videoId: 'abcdefghijk', enBaseUrl: 'https://evil.example/api/timedtext' })).toMatchObject({
      payload: { enBaseUrl: null }
    })
    expect(msg({ ok: true, videoId: 'bad' })).toBeNull()
    expect(msg({ ok: true, videoId: 'abcdefghijk' }, '3')).toBeNull()
    expect(msg({ ok: false, reason: 'x' })).toEqual({ kind: 'extract', requestId: 3, payload: { ok: false } })
    expect(msg({ nope: true })).toBeNull()
  })

  it('timedtext 地址校验', () => {
    expect(sanitizeTimedTextUrl('https://www.youtube.com/api/timedtext?x=1')).toBe('https://www.youtube.com/api/timedtext?x=1')
    expect(sanitizeTimedTextUrl('https://www.youtube.com/api/timedtext/../../x')).toBeNull()
    expect(sanitizeTimedTextUrl('https://user:pw@www.youtube.com/api/timedtext')).toBeNull()
    expect(sanitizeTimedTextUrl('https://www.youtube.com:8443/api/timedtext')).toBeNull()
    expect(sanitizeTimedTextUrl('https://m.youtube.com/api/timedtext')).toBeNull()
    expect(sanitizeTimedTextUrl(null)).toBeNull()
  })

  it('未知 kind / 非 JSON / 超长消息丢弃', () => {
    expect(parseBridgeMessage(YT, JSON.stringify({ kind: 'evil' }))).toBeNull()
    expect(parseBridgeMessage(YT, 'not json')).toBeNull()
    expect(parseBridgeMessage(YT, JSON.stringify([1]))).toBeNull()
    expect(parseBridgeMessage(YT, tick({ pad: 'x'.repeat(70_000) }))).toBeNull()
    expect(parseBridgeMessage(YT, JSON.stringify({ kind: 'dbg', msg: 'ok' }))).toEqual({ kind: 'dbg', msg: 'ok' })
  })
})

describe('顶层导航白名单', () => {
  it('YouTube / Google（含登录）放行，其他交外部浏览器，危险 scheme 拦截', () => {
    expect(navigationDecision('https://www.youtube.com/watch?v=abcdefghijk')).toBe('allow')
    expect(navigationDecision('https://accounts.google.com/ServiceLogin')).toBe('allow')
    expect(navigationDecision('https://consent.youtube.com/m')).toBe('allow')
    expect(navigationDecision('https://youtu.be/abcdefghijk')).toBe('allow')
    expect(navigationDecision('about:blank')).toBe('allow')
    expect(navigationDecision('https://example.com/')).toBe('external')
    expect(navigationDecision('https://www.youtube.com.evil.example/')).toBe('external')
    expect(navigationDecision('http://www.youtube.com/')).toBe('external')
    expect(navigationDecision('intent://scan/#Intent;scheme=zxing;end')).toBe('external')
    expect(navigationDecision('javascript:alert(1)')).toBe('block')
    expect(navigationDecision('file:///data/data/x')).toBe('block')
    expect(navigationDecision('not a url')).toBe('block')
  })

  it('watchUrl 只接受合法 videoId', () => {
    expect(watchUrl('abcdefghijk')).toBe('https://www.youtube.com/watch?v=abcdefghijk')
    expect(watchUrl('abc&list=1')).toBeNull()
  })
})

describe('探针脚本', () => {
  it('上报 ended；release 版不包装 pause()', () => {
    const messages: Record<string, unknown>[] = []
    let interval: (() => void) | null = null
    const ctx = {
      URLSearchParams,
      location: { pathname: '/watch', search: '?v=abcdefghijk', href: 'https://www.youtube.com/watch?v=abcdefghijk' },
      document: { querySelector: () => ({ currentTime: 99, duration: 99, paused: true, ended: true }) },
      HTMLMediaElement: { prototype: { pause: 'original' } },
      setInterval: (fn: () => void) => {
        interval = fn
      },
      window: { ReactNativeWebView: { postMessage: (raw: string) => messages.push(JSON.parse(raw)) } }
    }
    runInNewContext(probeScript(false), ctx)
    expect(ctx.HTMLMediaElement.prototype.pause).toBe('original')
    interval!()
    expect(messages[0]).toMatchObject({ kind: 'tick', videoId: 'abcdefghijk', paused: true, ended: true })

    const shorts = { ...ctx, window: { ReactNativeWebView: { postMessage: (raw: string) => messages.push(JSON.parse(raw)) } } }
    shorts.location = { pathname: '/shorts/abcdefghijk', search: '', href: '' }
    runInNewContext(probeScript(true), shorts)
    interval!()
    expect(messages[1]).toMatchObject({ videoId: 'abcdefghijk' })
    expect(typeof shorts.HTMLMediaElement.prototype.pause).toBe('function')
  })
})
