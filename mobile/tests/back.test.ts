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
})
