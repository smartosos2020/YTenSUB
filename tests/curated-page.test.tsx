// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { StrictMode } from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TooltipProvider } from '../src/renderer/src/components/ui/tooltip'

const mocks = vi.hoisted(() => ({
  curatedList: vi.fn(async () => []),
  favList: vi.fn(async () => []),
  curatedFeedbackGet: vi.fn(async () => ({ hidden: [], demoted: [], watched: [] })),
  settingsGet: vi.fn(async () => ({})),
  authGet: vi.fn(async () => null),
  entitlementGet: vi.fn(async () => null)
}))
vi.mock('../src/renderer/src/api', () => ({ api: mocks }))
vi.mock('../src/shared/auth-api', async (orig) => ({
  ...(await orig<typeof import('../src/shared/auth-api')>()),
  fetchFilterSensitive: vi.fn(async () => ({ on: true }))
}))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
import CuratedPage from '../src/renderer/src/pages/CuratedPage'

beforeAll(() => {
  window.matchMedia = vi.fn().mockImplementation((media: string) => ({ media, matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  globalThis.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} } as never
  // 新版 Chromium 的 Element.scrollTo 返回 Promise；effect 若把它当返回值，React 会把它当清理函数调用而崩溃
  Element.prototype.scrollTo = function () { return Promise.resolve() } as never
})
afterEach(cleanup)

describe('精选页', () => {
  it('scrollTo 返回 Promise 时，严格模式挂载与卸载都不崩溃', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const view = render(
      <StrictMode>
        <TooltipProvider>
          <MemoryRouter>
            <CuratedPage isActive />
          </MemoryRouter>
        </TooltipProvider>
      </StrictMode>
    )
    await act(async () => {})
    expect(view.container.childElementCount).toBeGreaterThan(0)
    expect(() => view.unmount()).not.toThrow()
    const effectWarnings = errors.mock.calls.filter((c) => String(c[0]).includes('must not return anything besides a function'))
    expect(effectWarnings).toEqual([])
    errors.mockRestore()
  })
})
