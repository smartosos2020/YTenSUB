// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { publishSide, registerSideToggle, toggleSide, useSideCollapsed } from '../src/renderer/src/lib/browse-bridge'

describe('右栏桥', () => {
  it('发布后订阅者读到最新折叠状态，page 为 null 时返回 null', () => {
    const { result } = renderHook(() => useSideCollapsed('local'))
    act(() => publishSide('local', true))
    expect(result.current).toBe(true)
    act(() => publishSide('local', false))
    expect(result.current).toBe(false)
    expect(renderHook(() => useSideCollapsed(null)).result.current).toBeNull()
  })

  it('尚未发布的页面返回 null', () => {
    expect(renderHook(() => useSideCollapsed('browse')).result.current).toBeNull()
  })

  it('toggleSide 调用已注册的开关，注销后不再调用', () => {
    const spy = vi.fn()
    registerSideToggle('local', spy)
    toggleSide('local')
    expect(spy).toHaveBeenCalledTimes(1)
    registerSideToggle('local', null)
    toggleSide('local')
    expect(spy).toHaveBeenCalledTimes(1)
  })
})
