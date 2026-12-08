import { describe, expect, it } from 'vitest'
import { watchKey, type KeyInput } from '../src/shared/watch-shortcuts'

const key = (p: Partial<KeyInput> & { key: string }): ReturnType<typeof watchKey> =>
  watchKey({ altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, editable: false, ...p })

describe('watchKey', () => {
  it('maps the watch shortcuts', () => {
    expect(key({ key: 'r' })).toBe('toggle-loop')
    expect(key({ key: 'R' })).toBe('toggle-loop') // Caps Lock
    expect(key({ key: 's' })).toBe('toggle-slow')
    expect(key({ key: 'S' })).toBe('toggle-slow')
    expect(key({ key: ' ' })).toBe('toggle-play')
    expect(key({ key: 'ArrowUp' })).toBe('prev')
    expect(key({ key: 'ArrowDown' })).toBe('next')
    expect(key({ key: 'ArrowLeft' })).toBe('back-5')
    expect(key({ key: 'ArrowRight' })).toBe('forward-5')
  })

  it('ignores text entry, modifiers and unknown keys', () => {
    expect(key({ key: 'r', editable: true })).toBeNull()
    expect(key({ key: ' ', editable: true })).toBeNull()
    expect(key({ key: 'r', ctrlKey: true })).toBeNull()
    expect(key({ key: 'ArrowLeft', altKey: true })).toBeNull()
    expect(key({ key: 'R', shiftKey: true })).toBeNull()
    expect(key({ key: 's', metaKey: true })).toBeNull()
    expect(key({ key: 'x' })).toBeNull()
    expect(key({ key: 'toString' })).toBeNull()
  })

  it('leaves Space and ←/→ to a focused <video>, keeps ↑/↓/R/S', () => {
    expect(key({ key: ' ', mediaFocused: true })).toBeNull()
    expect(key({ key: 'ArrowLeft', mediaFocused: true })).toBeNull()
    expect(key({ key: 'ArrowRight', mediaFocused: true })).toBeNull()
    expect(key({ key: 'ArrowUp', mediaFocused: true })).toBe('prev')
    expect(key({ key: 'ArrowDown', mediaFocused: true })).toBe('next')
    expect(key({ key: 'r', mediaFocused: true })).toBe('toggle-loop')
    expect(key({ key: 's', mediaFocused: true })).toBe('toggle-slow')
  })
})
