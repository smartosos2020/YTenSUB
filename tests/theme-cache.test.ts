// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { applyTheme, readThemeCache, THEME_CACHE_KEY } from '../src/renderer/src/theme'

beforeEach(() => {
  localStorage.clear()
  window.matchMedia = ((q: string) => ({ matches: false, media: q })) as unknown as typeof window.matchMedia
})

describe('主题缓存', () => {
  it('没有缓存时读到 null', () => {
    expect(readThemeCache()).toBeNull()
  })

  it('applyTheme 写入缓存，readThemeCache 读回同一组值', () => {
    applyTheme('night', 'purple')
    expect(JSON.parse(localStorage.getItem(THEME_CACHE_KEY)!)).toEqual({ theme: 'night', accent: 'purple' })
    expect(readThemeCache()).toEqual({ theme: 'night', accent: 'purple' })
  })

  it('缓存损坏或取值非法时按没有缓存处理', () => {
    localStorage.setItem(THEME_CACHE_KEY, '{oops')
    expect(readThemeCache()).toBeNull()
    localStorage.setItem(THEME_CACHE_KEY, JSON.stringify({ theme: 'neon', accent: 3 }))
    expect(readThemeCache()).toBeNull()
  })
})
