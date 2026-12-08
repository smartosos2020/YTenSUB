// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { TooltipProvider } from '../src/renderer/src/components/ui/tooltip'
import { DEFAULT_SETTINGS, type Settings } from '../src/shared/types'

const mocks = vi.hoisted(() => ({
  settingsGet: vi.fn(),
  settingsSet: vi.fn(async (p: unknown) => p),
  vocabList: vi.fn(async () => []),
  favList: vi.fn(async () => []),
  captionsCacheSize: vi.fn(async () => 3),
  captionsClearCache: vi.fn(async () => undefined),
  vocabVisualCacheSize: vi.fn(async () => 0),
  vocabVisualCacheClear: vi.fn(async () => undefined),
  statsGet: vi.fn(async () => ({})),
  appVersion: vi.fn(async () => '1.2.3'),
  updateCheck: vi.fn(async () => 'error'),
  updateOpenReleases: vi.fn(),
  dataExport: vi.fn(async () => 'C:\\backup.json'),
  dataImport: vi.fn(async () => null),
  syncStart: vi.fn(async () => null),
  syncStop: vi.fn(async () => undefined),
  syncRotateToken: vi.fn(async () => null),
  translate: vi.fn(async () => null),
  llmTest: vi.fn(async () => ({ ok: true, ms: 42 }))
}))
const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }))
vi.mock('../src/renderer/src/api', () => ({ api: mocks, SETTINGS_CHANGED_EVENT: 'ytensub:settings-changed' }))
vi.mock('sonner', () => ({ toast: toastMock, Toaster: () => null }))
import SettingsPage from '../src/renderer/src/pages/SettingsPage'

beforeAll(() => {
  window.matchMedia = vi.fn().mockImplementation((media: string) => ({ media, matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  // jsdom 没有 ResizeObserver（Radix Slider / Switch 量尺寸用）
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
})
beforeEach(() => {
  vi.clearAllMocks()
  mocks.settingsGet.mockResolvedValue({ ...DEFAULT_SETTINGS, captionPosition: { x: 0.3, y: 0.4 } } satisfies Settings)
})
afterEach(cleanup)

async function mount(): Promise<ReturnType<typeof render>> {
  const view = render(
    <TooltipProvider>
      <SettingsPage />
    </TooltipProvider>
  )
  await act(async () => {})
  return view
}

describe('设置页', () => {
  it('左侧 6 组导航，点击切换高亮', async () => {
    const view = await mount()
    const nav = view.getByRole('navigation', { name: '设置分区' })
    const items = within(nav).getAllByRole('button')
    expect(items.map((b) => b.textContent)).toEqual(['外观', '字幕', '翻译', 'LLM', '数据', '关于'])
    expect(items[0].getAttribute('aria-current')).toBe('true')
    fireEvent.click(items[4])
    expect(items[4].getAttribute('aria-current')).toBe('true')
    expect(items[0].getAttribute('aria-current')).toBeNull()
  })

  it('恢复默认位置把字幕浮层位置清回 null，之后按钮不可用', async () => {
    const view = await mount()
    const button = view.getByRole('button', { name: '恢复默认位置' }) as HTMLButtonElement
    expect(button.disabled).toBe(false)
    await act(async () => { fireEvent.click(button) })
    expect(mocks.settingsSet).toHaveBeenCalledWith({ captionPosition: null })
    expect(button.disabled).toBe(true)
    expect(toastMock.success).toHaveBeenCalledWith('字幕位置已恢复默认')
  })

  it('开关即时写盘，只发变化的键', async () => {
    const view = await mount()
    await act(async () => { fireEvent.click(view.getByRole('switch', { name: '悬停取词' })) })
    expect(mocks.settingsSet).toHaveBeenLastCalledWith({ hoverTranslate: true })
  })

  it('导入数据先确认，确认后才打开文件选择', async () => {
    const view = await mount()
    fireEvent.click(view.getByRole('button', { name: '导入数据' }))
    const dialog = await view.findByRole('alertdialog')
    expect(mocks.dataImport).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: '选择备份文件' })) })
    expect(mocks.dataImport).toHaveBeenCalledTimes(1)
  })

  it('恢复默认设置先确认，说明会重置的内容；取消不写盘', async () => {
    const view = await mount()
    const reset = view.getAllByRole('button', { name: '恢复默认设置' })
    fireEvent.click(reset[reset.length - 1])
    const dialog = await view.findByRole('alertdialog')
    expect(dialog.textContent).toContain('API Key')
    expect(dialog.textContent).toContain('网络代理')
    expect(dialog.textContent).toContain('字幕浮层位置')
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: '取消' })) })
    expect(mocks.settingsSet).not.toHaveBeenCalled()
  })

  it('检查更新失败提示指向下方网络代理', async () => {
    const view = await mount()
    await act(async () => { fireEvent.click(view.getByRole('button', { name: /检查更新/ })) })
    expect(view.getByRole('status').textContent).toBe('检查失败：网络异常。可在下方「网络代理」配置代理后重试')
  })

  it('导出成功用 Toast 提示', async () => {
    const view = await mount()
    await act(async () => { fireEvent.click(view.getByRole('button', { name: /导出数据/ })) })
    expect(toastMock.success).toHaveBeenCalledWith('已导出')
  })
})
