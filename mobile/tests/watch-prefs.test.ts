import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_WATCH_PREFS, loadWatchPrefs, parseWatchPrefs, saveWatchPrefs } from '../src/lib/watch-prefs'

describe('parseWatchPrefs', () => {
  it('空值和乱码得到默认值', () => {
    expect(parseWatchPrefs(null)).toEqual(DEFAULT_WATCH_PREFS)
    expect(parseWatchPrefs('garbage')).toEqual(DEFAULT_WATCH_PREFS)
  })
  it('合法 JSON 原样返回', () => {
    const p = { showZh: false, ratio: 0.4, collapsed: true }
    expect(parseWatchPrefs(JSON.stringify(p))).toEqual(p)
  })
  it('ratio 越界或类型错误得到 null', () => {
    expect(parseWatchPrefs('{"ratio":0.05}').ratio).toBeNull()
    expect(parseWatchPrefs('{"ratio":0.95}').ratio).toBeNull()
    expect(parseWatchPrefs('{"ratio":"x"}').ratio).toBeNull()
  })
  it('缺少 showZh 时为 true', () => {
    expect(parseWatchPrefs('{"ratio":0.4,"collapsed":true}').showZh).toBe(true)
  })
})

describe('loadWatchPrefs / saveWatchPrefs', () => {
  it('读取失败得到默认值', async () => {
    await expect(loadWatchPrefs(() => Promise.reject(new Error('x')))).resolves.toEqual(DEFAULT_WATCH_PREFS)
  })
  it('写入 JSON 字符串', async () => {
    const write = vi.fn().mockResolvedValue(undefined)
    const p = { showZh: false, ratio: 0.3, collapsed: false }
    await saveWatchPrefs(p, write)
    expect(JSON.parse(write.mock.calls[0][0])).toEqual(p)
  })
  it('写入被拒绝时不抛错', async () => {
    await expect(saveWatchPrefs(DEFAULT_WATCH_PREFS, () => Promise.reject(new Error('x')))).resolves.toBeUndefined()
  })
})
