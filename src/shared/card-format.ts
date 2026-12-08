const DAY = 86_400_000

/**
 * 卡片上的相对日期（发布时间 / 收藏时间）：今天、N 天前、N 个月前、N 年前。
 * ts 为毫秒时间戳；0、负数或未来时间按"无日期"返回 null（卡片不显示这一项）。
 */
export function relativeDate(ts: number | undefined, now: number = Date.now()): string | null {
  if (!ts || ts <= 0 || ts > now + DAY) return null
  const days = Math.floor(Math.max(0, now - ts) / DAY)
  if (days < 1) return '今天'
  if (days < 30) return `${days} 天前`
  if (days < 365) return `${Math.floor(days / 30)} 个月前`
  return `${Math.floor(days / 365)} 年前`
}

/** 无头像兜底：名字首字母 + 按名字哈希的稳定色相（两端共用） */
export function hueOf(s: string): number {
  let h = 0
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360
  return h
}
