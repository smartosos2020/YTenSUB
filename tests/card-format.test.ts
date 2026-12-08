import { describe, expect, it } from 'vitest'
import { hueOf, relativeDate } from '../src/shared/card-format'

const NOW = Date.UTC(2026, 11, 8, 12)
const DAY = 86_400_000

describe('relativeDate', () => {
  it('没有日期时返回 null', () => {
    expect(relativeDate(0, NOW)).toBeNull()
    expect(relativeDate(undefined, NOW)).toBeNull()
    expect(relativeDate(NOW + 3 * DAY, NOW)).toBeNull()
  })

  it('按天、月、年取整', () => {
    expect(relativeDate(NOW - 3600_000, NOW)).toBe('今天')
    expect(relativeDate(NOW - 3 * DAY, NOW)).toBe('3 天前')
    expect(relativeDate(NOW - 29 * DAY, NOW)).toBe('29 天前')
    expect(relativeDate(NOW - 65 * DAY, NOW)).toBe('2 个月前')
    expect(relativeDate(NOW - 800 * DAY, NOW)).toBe('2 年前')
  })
})

describe('hueOf', () => {
  it('同名同色、落在 0–359', () => {
    expect(hueOf('Kurzgesagt')).toBe(hueOf('Kurzgesagt'))
    for (const n of ['a', 'TED-Ed', '老高与小茉']) {
      const h = hueOf(n)
      expect(h).toBeGreaterThanOrEqual(0)
      expect(h).toBeLessThan(360)
    }
  })
})
