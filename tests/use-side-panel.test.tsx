// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { useSidePanel } from '../src/renderer/src/hooks/useSidePanel'

describe('useSidePanel', () => {
  beforeEach(() => localStorage.clear())

  it('toggleSide keeps identity across renders and still toggles', () => {
    const { result, rerender } = renderHook(() => useSidePanel('test:side'))
    const first = result.current.toggleSide
    rerender()
    expect(result.current.toggleSide).toBe(first)
    expect(result.current.sideCollapsed).toBe(false)
    act(() => result.current.toggleSide())
    expect(result.current.sideCollapsed).toBe(true)
    expect(localStorage.getItem('test:side-collapsed')).toBe('1')
    act(() => first())
    expect(result.current.sideCollapsed).toBe(false)
    expect(result.current.toggleSide).toBe(first)
  })
})
