import AsyncStorage from '@react-native-async-storage/async-storage'
import { beforeEach, describe, expect, it } from 'vitest'
import { readReviewStats, recordReview, REVIEW_STATS_KEY, todayReviewed } from '../src/lib/review-stats'
import { __resetAsyncStorage } from './mocks/async-storage'

const day = (y: number, m: number, d: number): number => new Date(y, m - 1, d, 12).getTime()

describe('mobile daily review stats', () => {
  beforeEach(() => __resetAsyncStorage())

  it('counts every rating and known only above level 0', async () => {
    const now = day(2026, 12, 8)
    await recordReview(0, now)
    await recordReview(2, now)
    expect(await readReviewStats()).toEqual({ '2026-12-08': { reviewed: 2, known: 1 } })
    expect(await todayReviewed(now)).toBe(2)
    expect(await todayReviewed(day(2026, 12, 9))).toBe(0)
  })

  it('treats a corrupt record as empty', async () => {
    await AsyncStorage.setItem(REVIEW_STATS_KEY, '[1,2]')
    expect(await readReviewStats()).toEqual({})
    await AsyncStorage.setItem(REVIEW_STATS_KEY, '{oops')
    expect(await todayReviewed()).toBe(0)
  })
})
