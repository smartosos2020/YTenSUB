/** 复习到期判断：从未复习（无 due）或到期时间已过 */
export function isDue(v: { reviewDue?: number }, now: number): boolean {
  return v.reviewDue === undefined || v.reviewDue <= now
}

export function countDue(list: readonly { reviewDue?: number }[], now: number): number {
  let n = 0
  for (const v of list) if (isDue(v, now)) n++
  return n
}

export function shuffle<T>(arr: readonly T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** 导航角标文案：0 → ''，1..99 → 数字，>99 → '99+' */
export function formatBadge(n: number): string {
  if (n <= 0) return ''
  return n > 99 ? '99+' : String(n)
}

/** 满级（已掌握）。与 types.ts 的 MASTERED_LEVEL 一致；这里单独写一份，手机端不必引 types.ts */
const TOP_LEVEL = 5

/** 评分规则（两端共用，行为不变）：认识 → 上一级 +1（从没复习过按 -1 算，所以新词第一次认识只到 0 级），封顶 5；不认识 → 0 */
export function nextLevel(prev: number | undefined, known: boolean): number {
  return known ? Math.min((prev ?? -1) + 1, TOP_LEVEL) : 0
}

/** 本地日期键 YYYY-MM-DD（按日复习统计用） */
export function dayKey(now: number): string {
  const d = new Date(now)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export type DayStats = Record<string, { reviewed: number; known: number }>

/** 记一次评分：reviewed 每次 +1；新等级 > 0 才算认识（与 PC store 现有规则一致）。返回新对象 */
export function bumpDayStats(stats: DayStats, day: string, newLevel: number): DayStats {
  const cur = stats[day] ?? { reviewed: 0, known: 0 }
  return { ...stats, [day]: { reviewed: cur.reviewed + 1, known: cur.known + (newLevel > 0 ? 1 : 0) } }
}

/** 今日进度 = 今天已复习 /（今天已复习 + 当前到期）；什么都不剩时算完成 */
export function todayProgress(reviewedToday: number, dueNow: number): number {
  const total = reviewedToday + dueNow
  return total === 0 ? 1 : reviewedToday / total
}

/** 预计时长：每词约 8 秒，向上取整到分钟 */
export function estimateMinutes(dueCount: number): number {
  return Math.ceil((dueCount * 8) / 60)
}
