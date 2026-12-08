import { beforeEach, describe, expect, it } from 'vitest'
import {
  emptyFeedback,
  loadFeedback,
  markNotInterestedVideo,
  markWatched,
  saveFeedback
} from '../src/lib/curated-feedback'
import { CuratedVideo, rankCurated } from '../src/lib/curated'
import { __resetAsyncStorage } from './mocks/async-storage'

// 反馈规则、排序与水平测试在根仓库 tests/recommend-feedback.test.ts 测（共享 src/shared 实现）；
// 这里只测手机端的 AsyncStorage 持久化，以及 rankCurated 转调共享实现时带上了 feedback。

describe('curated-feedback 持久化（AsyncStorage mock）', () => {
  beforeEach(() => __resetAsyncStorage())
  it('无存档 → 空反馈；写读回环一致', async () => {
    expect(await loadFeedback()).toEqual(emptyFeedback())
    const fb = markWatched(markNotInterestedVideo(emptyFeedback(), 'v1'), 'v2')
    await saveFeedback(fb)
    expect(await loadFeedback()).toEqual(fb)
  })
  it('损坏 JSON → 空反馈兜底', async () => {
    const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default
    await AsyncStorage.setItem('ytensub:curated-feedback-v1', '{broken')
    expect(await loadFeedback()).toEqual(emptyFeedback())
  })
})

describe('rankCurated + feedback', () => {
  const mk = (videoId: string, channelId: string, level = 'B1'): CuratedVideo => ({
    videoId, title: videoId, channel: channelId, channelId, duration: 600, level,
    tags: ['教育'], ytCategory: 'Education', thumbnail: '', publishedAt: 1, fetchedAt: 1
  })
  const prefs = { level: 'B1', tags: ['教育'] }

  it('不感兴趣的视频被隐藏', () => {
    const out = rankCurated([mk('a', 'c1'), mk('b', 'c2')], prefs, new Set(), 'seed',
      { notInterestedVideos: ['a'], notInterestedChannels: [], watchedVideos: [] })
    expect(out.map((v) => v.videoId)).toEqual(['b'])
  })
})
