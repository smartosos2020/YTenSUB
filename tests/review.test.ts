import { describe, expect, it } from 'vitest'
import {
  bumpDayStats,
  countDue,
  dayKey,
  estimateMinutes,
  formatBadge,
  isDue,
  nextLevel,
  shuffle,
  todayProgress
} from '../src/shared/review'
import { highlightParts } from '../src/shared/highlight'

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

describe('daily review progress', () => {
  it('dayKey uses the local date with zero padding', () => {
    expect(dayKey(new Date(2026, 0, 5, 23, 59).getTime())).toBe('2026-01-05')
    expect(dayKey(new Date(2026, 11, 28, 0, 1).getTime())).toBe('2026-12-28')
  })
  it('todayProgress = reviewed / (reviewed + due), 1 when nothing left', () => {
    expect(todayProgress(0, 0)).toBe(1)
    expect(todayProgress(3, 0)).toBe(1)
    expect(todayProgress(2, 6)).toBe(0.25)
    expect(todayProgress(0, 4)).toBe(0)
  })
  it('estimateMinutes rounds 8s per word up to whole minutes', () => {
    expect(estimateMinutes(0)).toBe(0)
    expect(estimateMinutes(1)).toBe(1)
    expect(estimateMinutes(7)).toBe(1)
    expect(estimateMinutes(8)).toBe(2)
    expect(estimateMinutes(15)).toBe(2)
    expect(estimateMinutes(16)).toBe(3)
  })
  it('bumpDayStats counts every rating, known only when the new level is above 0', () => {
    const a = bumpDayStats({}, '2026-12-08', 0)
    expect(a).toEqual({ '2026-12-08': { reviewed: 1, known: 0 } })
    const b = bumpDayStats(a, '2026-12-08', 2)
    expect(b['2026-12-08']).toEqual({ reviewed: 2, known: 1 })
    expect(a['2026-12-08']).toEqual({ reviewed: 1, known: 0 })
  })
  it('nextLevel keeps the existing rating rule', () => {
    expect(nextLevel(undefined, true)).toBe(0)
    expect(nextLevel(0, true)).toBe(1)
    expect(nextLevel(4, true)).toBe(5)
    expect(nextLevel(5, true)).toBe(5)
    expect(nextLevel(3, false)).toBe(0)
    expect(nextLevel(undefined, false)).toBe(0)
  })
})

describe('highlightParts', () => {
  it('falls back to the matcher when the exact word is absent', () => {
    const parts = highlightParts('She was running late', 'run', (t) => t.toLowerCase().startsWith('run'))
    expect(parts.filter((p) => p.hit).map((p) => p.text)).toEqual(['running'])
    expect(parts.map((p) => p.text).join('')).toBe('She was running late')
  })
  it('prefers exact matches', () => {
    const parts = highlightParts('Run, run!', 'run', () => true)
    expect(parts.filter((p) => p.hit).map((p) => p.text)).toEqual(['Run', 'run'])
  })
})
