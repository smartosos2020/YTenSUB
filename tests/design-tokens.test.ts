// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  ACCENT_KEYS,
  ACCENT_LABELS,
  DEFAULT_ACCENT,
  LEVEL_COLORS,
  accentSwatch,
  palette,
  paletteCssVars
} from '../src/shared/design-tokens'
import { applyTheme } from '../src/renderer/src/theme'

describe('design tokens', () => {
  it('resolves accent by scheme with blue fallback', () => {
    expect(palette('night', 'blue').accent).toBe('#0a84ff')
    expect(palette('day', 'blue').accent).toBe('#007aff')
    expect(palette('night', 'nope').accent).toBe('#0a84ff')
    expect(palette('night', 'blue').accentSoft).toBe('rgba(10,132,255,0.16)')
    expect(palette('day', 'green').accentSoft).toBe('rgba(36,138,61,0.1)')
    expect(palette('day', 'red').accentText).toBe('#b80012')
  })

  it('uses a different day background on mobile', () => {
    expect(palette('day', 'blue', 'mobile').bg).toBe('#f2f2f6')
    expect(palette('day', 'blue').bg).toBe('#ececf0')
    expect(palette('night', 'blue', 'mobile').bg).toBe('#0b0c10')
  })

  it('maps palette to kebab-case css variables', () => {
    const vars = paletteCssVars(palette('night', 'blue'))
    expect(vars['--yt-bg']).toBe('#0b0c10')
    expect(vars['--yt-accent-soft']).toBe('rgba(10,132,255,0.16)')
    expect(vars['--yt-fg-2']).toBe('#a1a1a8')
    expect(vars['--yt-line-2']).toBe('rgba(255,255,255,0.14)')
    expect(Object.keys(vars)).toHaveLength(19)
  })

  it('exposes accent metadata and level colors', () => {
    expect(ACCENT_KEYS).toEqual(['blue', 'green', 'purple', 'orange', 'pink', 'red'])
    expect(DEFAULT_ACCENT).toBe('blue')
    expect(ACCENT_LABELS.orange).toBe('橙色')
    expect(accentSwatch('purple')).toBe('#bf5af2')
    expect(LEVEL_COLORS.C2).toBe('#bf5af2')
  })

  it('applyTheme writes palette variables and color-scheme to <html>', () => {
    applyTheme('night', 'blue')
    const style = document.documentElement.style
    expect(style.getPropertyValue('--yt-accent')).toBe('#0a84ff')
    expect(style.colorScheme).toBe('dark')
  })
})
