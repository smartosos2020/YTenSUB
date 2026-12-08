// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { TooltipProvider } from '../src/renderer/src/components/ui/tooltip'
import type { Favorite } from '../src/shared/types'

const favorites: Favorite[] = Array.from({ length: 30 }, (_, i) => ({
  videoId: `v${i}`, title: `Video ${i}`, channel: i % 2 ? 'TED' : 'Vox', thumbnail: '',
  folderId: null, addedAt: Date.now() - i * 1000, level: 'B1', levelAuto: false, tags: ['教育']
}))

const mocks = vi.hoisted(() => ({
  favList: vi.fn(async () => [] as unknown[]),
  folderList: vi.fn(async () => []),
  settingsGet: vi.fn(async () => ({})),
  favEstimateLevel: vi.fn(async () => null),
  shadowingGet: vi.fn(async () => null)
}))
vi.mock('../src/renderer/src/api', () => ({ api: mocks, VOCAB_CHANGED_EVENT: 'vocab-changed', SETTINGS_CHANGED_EVENT: 'settings-changed' }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
import FavoritesPage from '../src/renderer/src/pages/FavoritesPage'

beforeAll(() => {
  window.matchMedia = vi.fn().mockImplementation((media: string) => ({ media, matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  globalThis.ResizeObserver ??= class { observe(): void {} unobserve(): void {} disconnect(): void {} } as never
  Element.prototype.scrollTo = function () { return Promise.resolve() } as never
})
afterEach(cleanup)

describe('收藏页', () => {
  // 分页和难度、标签挤一行时，有左栏后右侧只剩约 900px，标签被挤成两行
  it('分页放在标题说明行右侧，不和标签筛选挤一行', async () => {
    mocks.favList.mockResolvedValue(favorites)
    const view = render(
      <TooltipProvider>
        <MemoryRouter>
          <FavoritesPage />
        </MemoryRouter>
      </TooltipProvider>
    )
    await act(async () => {})
    const pager = view.getByRole('navigation', { name: '分页' })
    expect(view.container.querySelector('header')!.contains(pager)).toBe(true)
    expect(view.getByRole('group', { name: '标签筛选' }).parentElement!.contains(pager)).toBe(false)
  })
})
