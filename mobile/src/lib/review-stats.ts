import AsyncStorage from '@react-native-async-storage/async-storage'
import { bumpDayStats, dayKey, type DayStats } from '../../../src/shared/review'

/**
 * 按日复习记录（设计 6.5）：只存本机、不同步，结构同 PC 的 stats。
 * 规则同 PC store.updateVocabReview：每评一次 reviewed+1，新等级 > 0 才 known+1。
 */
export const REVIEW_STATS_KEY = 'ytensub:review-stats-v1'

/** 只保留最近这么多天，免得记录无限增长 */
const KEEP_DAYS = 400

export async function readReviewStats(): Promise<DayStats> {
  try {
    const raw = await AsyncStorage.getItem(REVIEW_STATS_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as DayStats) : {}
  } catch {
    return {}
  }
}

/** 评分后记一笔（写失败静默：统计不影响复习本身） */
export async function recordReview(newLevel: number, now = Date.now()): Promise<void> {
  const stats = bumpDayStats(await readReviewStats(), dayKey(now), newLevel)
  const days = Object.keys(stats).sort()
  for (const d of days.slice(0, Math.max(0, days.length - KEEP_DAYS))) delete stats[d]
  await AsyncStorage.setItem(REVIEW_STATS_KEY, JSON.stringify(stats)).catch(() => {})
}

export async function todayReviewed(now = Date.now()): Promise<number> {
  return (await readReviewStats())[dayKey(now)]?.reviewed ?? 0
}
