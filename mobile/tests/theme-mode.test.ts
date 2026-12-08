import { describe, expect, it } from 'vitest'
import { parseStoredMode, resolveDark } from '../src/lib/theme-mode'

describe('parseStoredMode 读取存储的主题', () => {
  it('空值与未知值回到跟随系统', () => {
    expect(parseStoredMode(null)).toBe('system')
    expect(parseStoredMode('x')).toBe('system')
  })
  it('旧版 dark / light 原样保留', () => {
    expect(parseStoredMode('light')).toBe('light')
    expect(parseStoredMode('dark')).toBe('dark')
    expect(parseStoredMode('system')).toBe('system')
  })
})

describe('resolveDark 解析实际明暗', () => {
  it('跟随系统：取系统值，未知时按夜间', () => {
    expect(resolveDark('system', 'light')).toBe(false)
    expect(resolveDark('system', 'dark')).toBe(true)
    expect(resolveDark('system', null)).toBe(true)
    expect(resolveDark('system', undefined)).toBe(true)
  })
  it('固定模式忽略系统值', () => {
    expect(resolveDark('light', 'dark')).toBe(false)
    expect(resolveDark('dark', 'light')).toBe(true)
  })
})
