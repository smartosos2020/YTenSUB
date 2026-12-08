import { createContext, runInContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { VISIBILITY_SPOOF } from '../src/lib/extract'
import { applyWebThemeScript, colorSchemeSpoofScript, themeSwitchAction, WEB_THEME_STYLE_ID } from '../src/lib/web-theme'

interface FakeStyle { id: string; textContent: string; parentNode: FakeHead | null }
interface FakeHead { children: FakeStyle[]; appendChild(s: FakeStyle): void; removeChild(s: FakeStyle): void }

function makeContext(opts: { withObserver?: boolean; withComputedStyle?: boolean } = {}) {
  let origCalls = 0
  let ytDark = false
  const posted: string[] = []
  const head: FakeHead = {
    children: [],
    appendChild(s) { s.parentNode = head; head.children.push(s) },
    removeChild(s) { head.children = head.children.filter((c) => c !== s); s.parentNode = null }
  }
  const document = {
    head,
    documentElement: { hasAttribute: (name: string) => name === 'dark' && ytDark },
    querySelector: () => null,
    getElementById: (id: string) => head.children.find((c) => c.id === id) ?? null,
    createElement: (): FakeStyle => ({ id: '', textContent: '', parentNode: null })
  }
  const ctx: Record<string, unknown> = {
    document,
    setTimeout: (fn: () => void) => { fn(); return 1 },
    ReactNativeWebView: { postMessage: (m: string) => posted.push(m) },
    matchMedia: (q: string) => { origCalls++; return { matches: false, media: q } }
  }
  if (opts.withObserver) {
    ctx.MutationObserver = class { observe(): void {} }
  }
  if (opts.withComputedStyle) ctx.getComputedStyle = () => ({ backgroundColor: '' })
  ctx.window = ctx
  createContext(ctx)
  return {
    run: (code: string) => runInContext(code, ctx),
    mm: (q: string) => (ctx.matchMedia as (q: string) => { matches: boolean; media: string })(q),
    origCalls: () => origCalls,
    setYtDark: (v: boolean) => { ytDark = v },
    style: () => head.children.find((c) => c.id === WEB_THEME_STYLE_ID) ?? null,
    posted
  }
}

describe('colorSchemeSpoofScript', () => {
  it('spoof reports the app mode', () => {
    const c = makeContext()
    expect(c.run(colorSchemeSpoofScript(true))).toBe(true)
    expect(c.mm('(prefers-color-scheme: dark)').matches).toBe(true)
    expect(c.mm('(prefers-color-scheme: light)').matches).toBe(false)
    const before = c.origCalls()
    c.mm('(max-width: 600px)')
    expect(c.origCalls()).toBe(before + 1)
  })

  it('spoof is installed once and follows later mode', () => {
    const c = makeContext()
    c.run(colorSchemeSpoofScript(true))
    const darkQuery = c.mm('(prefers-color-scheme: dark)')
    c.run(colorSchemeSpoofScript(false))
    const before = c.origCalls()
    c.mm('(prefers-color-scheme: dark)')
    expect(c.origCalls()).toBe(before)
    expect(darkQuery.matches).toBe(false)
  })
})

describe('applyWebThemeScript', () => {
  it('apply inverts on mismatch and removes when matched', () => {
    const c = makeContext({ withObserver: true })
    c.setYtDark(true)
    expect(c.run(applyWebThemeScript(false))).toBe(true)
    expect(c.style()).not.toBeNull()
    expect(c.posted.some((m) => JSON.parse(m).msg.includes('invert=true'))).toBe(true)
    c.setYtDark(false)
    c.run(applyWebThemeScript(false))
    expect(c.style()).toBeNull()
    expect(JSON.parse(c.posted[c.posted.length - 1])).toMatchObject({ kind: 'dbg' })
  })

  it('invert css keeps fullscreen video colours', () => {
    const c = makeContext()
    c.setYtDark(false)
    c.run(applyWebThemeScript(true))
    expect(c.style()?.textContent).toContain(':fullscreen video')
  })

  it('both scripts tolerate a context without MutationObserver or getComputedStyle', () => {
    const c = makeContext()
    expect(() => c.run(colorSchemeSpoofScript(false))).not.toThrow()
    expect(() => c.run(applyWebThemeScript(true))).not.toThrow()
    expect(c.style()).not.toBeNull()
  })
})

describe('themeSwitchAction', () => {
  it('模式没变（首次挂载或重渲染）：只断言当前主题', () => {
    expect(themeSwitchAction(true, true, false)).toBe('assert')
    expect(themeSwitchAction(false, false, true)).toBe('assert')
  })

  it('不在视频页时切换模式：整页刷新，让 YouTube 按新模式原生渲染', () => {
    expect(themeSwitchAction(true, false, false)).toBe('reload')
    expect(themeSwitchAction(false, true, false)).toBe('reload')
  })

  it('在视频页（播放或暂停）时切换模式：不刷新，先套反色滤镜', () => {
    expect(themeSwitchAction(true, false, true)).toBe('assert')
    expect(themeSwitchAction(false, true, true)).toBe('assert')
  })
})

describe('开机注入拼接', () => {
  it('接在以裸 true 结尾的可见性补丁后面也能执行（观看页就是这样拼的）', () => {
    const ctx: Record<string, unknown> = {
      document: { addEventListener: () => undefined },
      matchMedia: () => ({ matches: false })
    }
    ctx.window = ctx
    runInContext(VISIBILITY_SPOOF + '\n' + colorSchemeSpoofScript(true), createContext(ctx))
    expect(ctx.__ytensubMql).toBe(true)
    expect((ctx.matchMedia as (q: string) => { matches: boolean })('(prefers-color-scheme: dark)').matches).toBe(true)
  })
})
