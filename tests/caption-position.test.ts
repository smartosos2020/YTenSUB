import { describe, expect, it } from 'vitest'
import {
  anchorStyle,
  normalizeCaptionPosition,
  positionFromDrag
} from '../src/renderer/src/lib/caption-position'

describe('normalizeCaptionPosition', () => {
  it('rejects non-objects, non-finite numbers and out-of-range values', () => {
    for (const raw of [null, 'x', { x: 'a', y: 1 }, { x: NaN, y: 0.5 }, { x: 1.5, y: 0.5 }]) {
      expect(normalizeCaptionPosition(raw)).toBeNull()
    }
  })
  it('keeps in-range values and clamps to the allowed range', () => {
    expect(normalizeCaptionPosition({ x: 0.5, y: 0.8 })).toEqual({ x: 0.5, y: 0.8 })
    expect(normalizeCaptionPosition({ x: 0.01, y: 0.05 })).toEqual({ x: 0.05, y: 0.1 })
  })
})

describe('positionFromDrag / anchorStyle', () => {
  const box = { width: 1000, height: 800 }
  it('moves by the drag delta as a fraction of the box', () => {
    const p = positionFromDrag({ x: 0.5, y: 0.8 }, 100, -80, box)
    expect(p.x).toBeCloseTo(0.6)
    expect(p.y).toBeCloseTo(0.7)
  })
  it('clamps at the edges', () => {
    expect(positionFromDrag({ x: 0.9, y: 0.2 }, 5000, -5000, box)).toEqual({ x: 0.95, y: 0.1 })
  })
  it('anchorStyle is undefined for null and percent based otherwise', () => {
    expect(anchorStyle(null)).toBeUndefined()
    expect(anchorStyle({ x: 0.25, y: 0.5 })?.left).toBe('25%')
  })
})
