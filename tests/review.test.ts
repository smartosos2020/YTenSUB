import { describe, expect, it } from 'vitest'
import { countDue, formatBadge, isDue, shuffle } from '../src/shared/review'

describe('shared review helpers', () => {
  it('isDue: undefined or past due', () => {
    expect(isDue({}, 1000)).toBe(true)
    expect(isDue({ reviewDue: 1000 }, 1000)).toBe(true)
    expect(isDue({ reviewDue: 1001 }, 1000)).toBe(false)
  })
  it('countDue', () => {
    expect(countDue([{}, { reviewDue: 5 }, { reviewDue: 50 }], 10)).toBe(2)
  })
  it('shuffle does not mutate input', () => {
    const src = [1, 2, 3]
    const out = shuffle(src)
    expect(src).toEqual([1, 2, 3])
    expect([...out].sort()).toEqual([1, 2, 3])
  })
  it('formatBadge', () => {
    expect(formatBadge(0)).toBe('')
    expect(formatBadge(12)).toBe('12')
    expect(formatBadge(100)).toBe('99+')
  })
})
