// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TooltipProvider } from '../src/renderer/src/components/ui/tooltip'
import type { CuratedVideo } from '../src/shared/curated'
import { emptyFeedback } from '../src/shared/curated-feedback'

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

const video = (videoId: string, channel: string, title: string): CuratedVideo => ({
  videoId, title, channel, channelId: `ch-${channel}`, duration: 600, level: 'B1', tags: [],
  ytCategory: 'Education', thumbnail: '', publishedAt: Date.now(), fetchedAt: Date.now()
})

async function renderWithVideos() {
  mocks.curatedFeedbackGet.mockResolvedValue(emptyFeedback() as never)
  mocks.curatedList.mockResolvedValue([
    video('a1', 'TED', 'Alpha talk'),
    video('a2', 'TED', 'Beta talk'),
    video('b1', 'BBC News', 'Gamma news'),
    video('c1', 'Vox', 'Delta explainer')
  ] as never)
  const view = render(
    <TooltipProvider>
      <MemoryRouter>
        <CuratedPage isActive />
      </MemoryRouter>
    </TooltipProvider>
  )
  await act(async () => {})
  const column = () => within(view.getByRole('navigation', { name: '创作者' })).getAllByRole('button')
  return { ...view, column }
}

describe('精选页创作者左栏', () => {
  it('左栏竖排：全部在最上，创作者按名字排序并带视频数；不再有创作者横条', async () => {
    const { column, container } = await renderWithVideos()
    expect(column().map((b) => b.title || b.textContent?.replace(/\d+$/, ''))).toEqual(['全部', 'BBC News', 'TED', 'Vox'])
    expect(column().map((b) => b.textContent?.match(/\d+$/)?.[0])).toEqual(['4', '1', '2', '1'])
    expect(container.querySelector('[role="group"][aria-label="创作者"]')).toBeNull()
  })

  it('点创作者只显示他的视频，点全部恢复', async () => {
    const view = await renderWithVideos()
    const ted = view.column().find((b) => b.title === 'TED')!
    await act(async () => { fireEvent.click(ted) })
    expect(ted.getAttribute('aria-pressed')).toBe('true')
    expect(view.getByRole('button', { name: '打开 Alpha talk' })).toBeTruthy()
    expect(view.getByRole('button', { name: '打开 Beta talk' })).toBeTruthy()
    expect(view.queryByRole('button', { name: '打开 Gamma news' })).toBeNull()
    await act(async () => { fireEvent.click(view.column()[0]) })
    expect(view.getByRole('button', { name: '打开 Gamma news' })).toBeTruthy()
  })

  it('页头搜索同时筛左栏和卡片', async () => {
    const view = await renderWithVideos()
    await act(async () => {
      fireEvent.change(view.getByRole('textbox', { name: '搜索标题或创作者' }), { target: { value: 'vox' } })
    })
    expect(view.column().map((b) => b.title || '全部')).toEqual(['全部', 'Vox'])
    expect(view.getByRole('button', { name: '打开 Delta explainer' })).toBeTruthy()
    expect(view.queryByRole('button', { name: '打开 Alpha talk' })).toBeNull()
  })

  it('分页放在标题说明行右侧，不和标签筛选挤一行', async () => {
    mocks.curatedFeedbackGet.mockResolvedValue(emptyFeedback() as never)
    mocks.curatedList.mockResolvedValue(
      Array.from({ length: 30 }, (_, i) => video(`v${i}`, i % 2 ? 'TED' : 'Vox', `Video ${i}`)) as never
    )
    const view = render(
      <TooltipProvider>
        <MemoryRouter>
          <CuratedPage isActive />
        </MemoryRouter>
      </TooltipProvider>
    )
    await act(async () => {})
    const pager = view.getByRole('navigation', { name: '分页' })
    expect(view.container.querySelector('header')!.contains(pager)).toBe(true)
    expect(view.getByRole('group', { name: '兴趣标签' }).parentElement!.contains(pager)).toBe(false)
  })

  it('选中的创作者不匹配搜索词时仍留在左栏高亮，空结果说明原因并可一键看全部创作者', async () => {
    const view = await renderWithVideos()
    await act(async () => { fireEvent.click(view.column().find((b) => b.title === 'TED')!) })
    await act(async () => {
      fireEvent.change(view.getByRole('textbox', { name: '搜索标题或创作者' }), { target: { value: 'news' } })
    })
    expect(view.column().map((b) => b.title || '全部')).toEqual(['全部', 'BBC News', 'TED'])
    expect(view.column().find((b) => b.title === 'TED')!.getAttribute('aria-pressed')).toBe('true')
    expect(view.getByText('「TED」里没有匹配的精选')).toBeTruthy()
    await act(async () => { fireEvent.click(view.getByRole('button', { name: '看全部创作者' })) })
    expect(view.column().map((b) => b.title || '全部')).toEqual(['全部', 'BBC News'])
    expect(view.column()[0].getAttribute('aria-pressed')).toBe('true')
    expect(view.getByRole('button', { name: '打开 Gamma news' })).toBeTruthy()
  })
})
