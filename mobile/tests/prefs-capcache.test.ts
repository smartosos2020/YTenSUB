import AsyncStorage from '@react-native-async-storage/async-storage'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPrefsUploader } from '../src/lib/prefs-sync'
import { __resetCapcacheForTests, CAPCACHE_MAX, capcacheGet, capcachePut } from '../src/lib/capcache'
import { __resetAsyncStorage } from './mocks/async-storage'

describe('精选偏好上传：只在用户真实修改时上传', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('创建（载入缓存时界面只 setState，不经过上传器）不会上传', async () => {
    const upload = vi.fn(async () => {})
    const saveLocal = vi.fn(async () => {})
    const uploader = createPrefsUploader({ saveLocal, upload, now: () => 123 })
    await vi.advanceTimersByTimeAsync(5000)
    expect(upload).not.toHaveBeenCalled()
    expect(saveLocal).not.toHaveBeenCalled()
    uploader.dispose()
  })

  it('用户修改：立即写本地（新 updatedAt），防抖后只上传最后一次', async () => {
    const upload = vi.fn(async () => {})
    const saveLocal = vi.fn(async () => {})
    let t = 1000
    const uploader = createPrefsUploader({ saveLocal, upload, now: () => t, delayMs: 1000 })
    uploader.userChanged('B1', [])
    t = 2000
    uploader.userChanged('B1', ['科技'])
    expect(saveLocal).toHaveBeenCalledTimes(2)
    expect(saveLocal).toHaveBeenLastCalledWith({ curatedLevel: 'B1', curatedTags: ['科技'], updatedAt: 2000 })
    await vi.advanceTimersByTimeAsync(999)
    expect(upload).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(upload).toHaveBeenCalledTimes(1)
    expect(upload).toHaveBeenCalledWith({ curatedLevel: 'B1', curatedTags: ['科技'], updatedAt: 2000 })
  })

  it('dispose 取消尚未发出的上传；上传失败不抛出', async () => {
    const upload = vi.fn(async () => {
      throw new Error('offline')
    })
    const uploader = createPrefsUploader({ saveLocal: async () => {}, upload })
    uploader.userChanged(null, [])
    uploader.dispose()
    await vi.advanceTimersByTimeAsync(5000)
    expect(upload).not.toHaveBeenCalled()
    uploader.userChanged('A2', [])
    await vi.advanceTimersByTimeAsync(5000)
    expect(upload).toHaveBeenCalledTimes(1)
  })
})

describe('字幕缓存：每视频单独存储 + 串行 LRU 索引', () => {
  const cue = [{ start: 0, dur: 1, text: 'hi' }]

  beforeEach(() => {
    __resetAsyncStorage()
    __resetCapcacheForTests()
    vi.restoreAllMocks()
  })

  it('命中返回条目；空字幕不缓存；旧整表键被清理', async () => {
    await AsyncStorage.setItem('ytensub:capcache', '{"huge":true}')
    await capcachePut('abcdefghijk', { title: 'T', en: cue, zh: null })
    await capcachePut('emptyvideo1', { title: 'E', en: [], zh: null })
    expect((await capcacheGet('abcdefghijk'))?.title).toBe('T')
    expect(await capcacheGet('emptyvideo1')).toBeNull()
    expect(await AsyncStorage.getItem('ytensub:capcache')).toBeNull()
    expect(await AsyncStorage.getItem('ytensub:capcache-v2:abcdefghijk')).not.toBeNull()
  })

  it('超过上限按最近观看淘汰最旧；命中刷新可避免被淘汰', async () => {
    let now = 1
    vi.spyOn(Date, 'now').mockImplementation(() => now++)
    for (let i = 0; i < CAPCACHE_MAX; i++) await capcachePut(`video-${i}`, { title: `${i}`, en: cue, zh: null })
    // 看一下最旧的 video-0，刷新锚点
    expect(await capcacheGet('video-0')).not.toBeNull()
    await capcachePut('video-new', { title: 'new', en: cue, zh: null })
    expect(await capcacheGet('video-0')).not.toBeNull()
    expect(await capcacheGet('video-1')).toBeNull() // 被淘汰的是 video-1
    expect(await AsyncStorage.getItem('ytensub:capcache-v2:video-1')).toBeNull()
    const index = JSON.parse((await AsyncStorage.getItem('ytensub:capcache-index-v2'))!)
    expect(Object.keys(index)).toHaveLength(CAPCACHE_MAX)
  })

  it('并发的命中刷新与写入不会互相覆盖索引', async () => {
    const origGet = AsyncStorage.getItem.bind(AsyncStorage)
    const origSet = AsyncStorage.setItem.bind(AsyncStorage)
    vi.spyOn(AsyncStorage, 'getItem').mockImplementation(async (k: string) => {
      await new Promise((r) => setTimeout(r, Math.random() * 5))
      return origGet(k)
    })
    vi.spyOn(AsyncStorage, 'setItem').mockImplementation(async (k: string, v: string) => {
      await new Promise((r) => setTimeout(r, Math.random() * 5))
      return origSet(k, v)
    })
    await capcachePut('aaaaaaaaaaa', { title: 'A', en: cue, zh: null })
    await Promise.all([
      capcacheGet('aaaaaaaaaaa'),
      capcachePut('bbbbbbbbbbb', { title: 'B', en: cue, zh: null }),
      capcacheGet('aaaaaaaaaaa'),
      capcachePut('ccccccccccc', { title: 'C', en: cue, zh: null }),
      capcachePut('ddddddddddd', { title: 'D', en: cue, zh: null })
    ])
    const index = JSON.parse((await origGet('ytensub:capcache-index-v2'))!)
    expect(Object.keys(index).sort()).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd'])
    for (const id of Object.keys(index)) expect(await origGet(`ytensub:capcache-v2:${id}`)).not.toBeNull()
  })
})
