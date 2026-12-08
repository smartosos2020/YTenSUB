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
