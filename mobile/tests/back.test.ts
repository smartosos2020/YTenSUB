import { describe, expect, it } from 'vitest'
import { resolveBack } from '../src/lib/back'

describe('resolveBack 安卓返回键', () => {
  it('观看页且网页能后退：网页后退', () => {
    expect(resolveBack({ tab: 'watch', webCanGoBack: true })).toBe('webview-back')
  })
  it('观看页且网页不能后退：交给系统', () => {
    expect(resolveBack({ tab: 'watch', webCanGoBack: false })).toBe('system')
  })
  it('其他标签：回到观看页，不管网页能否后退', () => {
    expect(resolveBack({ tab: 'study', webCanGoBack: true })).toBe('to-watch')
    expect(resolveBack({ tab: 'my', webCanGoBack: false })).toBe('to-watch')
    expect(resolveBack({ tab: 'curated', webCanGoBack: false })).toBe('to-watch')
    expect(resolveBack({ tab: 'fav', webCanGoBack: true })).toBe('to-watch')
  })
  it('观看页网页全屏：先退出全屏，不管网页能否后退', () => {
    expect(resolveBack({ tab: 'watch', webCanGoBack: true, webFullscreen: true })).toBe('web-exit-fullscreen')
    expect(resolveBack({ tab: 'watch', webCanGoBack: false, webFullscreen: true })).toBe('web-exit-fullscreen')
  })
  it('其他标签忽略网页全屏', () => {
    expect(resolveBack({ tab: 'study', webCanGoBack: true, webFullscreen: true })).toBe('to-watch')
  })
  it('未全屏时沿用原规则', () => {
    expect(resolveBack({ tab: 'watch', webCanGoBack: true, webFullscreen: false })).toBe('webview-back')
    expect(resolveBack({ tab: 'watch', webCanGoBack: false, webFullscreen: false })).toBe('system')
  })
  it('观看页面板打开：先关面板，优先于全屏与网页后退', () => {
    expect(resolveBack({ tab: 'watch', sheetOpen: true, webFullscreen: true, webCanGoBack: true })).toBe('close-sheet')
  })
  it('面板没开：沿用全屏规则', () => {
    expect(resolveBack({ tab: 'watch', sheetOpen: false, webFullscreen: true, webCanGoBack: true })).toBe('web-exit-fullscreen')
  })
  it('其他标签忽略面板状态', () => {
    expect(resolveBack({ tab: 'fav', sheetOpen: true, webCanGoBack: false })).toBe('to-watch')
  })
})
