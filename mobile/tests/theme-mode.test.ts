import { describe, expect, it } from 'vitest'
import { loadStoredMode, nativeScheme, parseStoredMode, resolveDark } from '../src/lib/theme-mode'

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

describe('loadStoredMode 启动时读取主题', () => {
  it('读到的值按 parseStoredMode 解析', async () => {
    expect(await loadStoredMode(async () => 'light')).toBe('light')
    expect(await loadStoredMode(async () => 'dark')).toBe('dark')
    expect(await loadStoredMode(async () => null)).toBe('system')
  })
  it('读取失败按跟随系统', async () => {
    expect(await loadStoredMode(() => Promise.reject(new Error('io')))).toBe('system')
  })
})

describe('nativeScheme 同步给原生外观的值', () => {
  it('跟随系统为 unspecified，夜间 / 白天原样', () => {
    expect(nativeScheme('system')).toBe('unspecified')
    expect(nativeScheme('dark')).toBe('dark')
    expect(nativeScheme('light')).toBe('light')
  })
})
