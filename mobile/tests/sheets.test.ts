import { describe, expect, it, vi } from 'vitest'
import { closeTopSheet, openSheetCount, registerSheet, sheetAction } from '../src/lib/sheets'

describe('sheet registry', () => {
  it('closes the most recently opened sheet first', () => {
    const a = vi.fn()
    const b = vi.fn()
    const offA = registerSheet(a)
    const offB = registerSheet(b)
    expect(closeTopSheet()).toBe(true)
    expect(b).toHaveBeenCalledTimes(1)
    expect(a).not.toHaveBeenCalled()
    offB()
    expect(closeTopSheet()).toBe(true)
    expect(a).toHaveBeenCalledTimes(1)
    offA()
    expect(openSheetCount()).toBe(0)
  })

  it('returns false when nothing is open', () => {
    expect(closeTopSheet()).toBe(false)
  })

  it('unregistering twice is harmless', () => {
    const off = registerSheet(() => {})
    off()
    off()
    expect(openSheetCount()).toBe(0)
  })
})

describe('sheetAction', () => {
  it('never dismisses a sheet that was not presented (would lock it in DISMISSING)', () => {
    expect(sheetAction(false, false)).toBe('none')
  })

  it('presents when opened and dismisses only a shown sheet', () => {
    expect(sheetAction(true, false)).toBe('present')
    expect(sheetAction(false, true)).toBe('dismiss')
  })
})
