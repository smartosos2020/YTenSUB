// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import CaptionOverlay from '../src/renderer/src/components/CaptionOverlay'
import SubtitlePanel from '../src/renderer/src/components/SubtitlePanel'
import NavRail from '../src/renderer/src/components/NavRail'
import { TooltipProvider } from '../src/renderer/src/components/ui/tooltip'

afterEach(cleanup)

const noop = (): void => {}
const cues = [{ start: 0, dur: 1, text: 'Hello world' }]

describe('stale activeIdx after cues are cleared', () => {
  it('CaptionOverlay renders nothing instead of throwing', () => {
    const { container } = render(
      <CaptionOverlay cues={[]} activeIdx={3} opacity={1} fontSize={20} zhSize={16} fontFamily=""
        weight={400} shadow texture="solid" showZh={false} zhLines={null} knownWords={new Set()}
        onWordSelect={noop} onCaptionEnter={noop} onCaptionLeave={noop} />
    )
    expect(container.firstChild).toBeNull()
  })

  for (const list of [[], cues]) {
    it(`SubtitlePanel tolerates out-of-range activeIdx (${list.length} cues)`, () => {
      expect(() =>
        render(
          <SubtitlePanel cues={list} windowed activeIdx={5} hasCaptions onSeek={noop}
            onWordSelect={noop} showZh={false} zhLines={null} zhLoading={false}
            onShowZhChange={noop} knownWords={new Set()} savedTranslations={new Map()}
            looping={false} onLoopChange={noop} hasZhNative={false} zhOffset={0}
            onZhOffset={noop} onExport={noop} />
        )
      ).not.toThrow()
    })
  }
})

describe('CaptionOverlay position', () => {
  const base = { opacity: 1, fontSize: 20, zhSize: 16, fontFamily: '', weight: 400, shadow: true,
    texture: 'solid' as const, showZh: false, zhLines: null, knownWords: new Set<string>(),
    onWordSelect: noop, onCaptionEnter: noop, onCaptionLeave: noop }
  it('double-click on empty space resets the position, on a word it does not', () => {
    const onPositionChange = vi.fn()
    const { container } = render(
      <CaptionOverlay {...base} cues={cues} activeIdx={0} onPositionChange={onPositionChange} />
    )
    fireEvent.doubleClick(container.querySelector('.word')!)
    expect(onPositionChange).not.toHaveBeenCalled()
    fireEvent.doubleClick(container.querySelector('.caption-line')!)
    expect(onPositionChange).toHaveBeenCalledWith(null)
  })
  it('anchors the root at the saved position', () => {
    const { container } = render(
      <CaptionOverlay {...base} cues={cues} activeIdx={0} position={{ x: 0.25, y: 0.5 }} />
    )
    expect((container.firstChild as HTMLElement).style.left).toBe('25%')
    expect((container.firstChild as HTMLElement).style.width).toBe('100%')
  })
})

describe('NavRail link classes', () => {
  it('settings link has a static class string with aria-current variants', () => {
    const { getByLabelText } = render(
      <MemoryRouter initialEntries={['/settings']}>
        <TooltipProvider>
          <NavRail dueCount={120} update={{ state: 'none', pct: 0, onClick: noop }} version="1.0.0"
            hint="" collapsed={false} onTransitionEnd={noop} />
        </TooltipProvider>
      </MemoryRouter>
    )
    const cls = getByLabelText('设置').className
    expect(cls).toContain('aria-[current=page]:bg-brand-soft')
    expect(cls).not.toContain('=>')
  })
})

describe('NavRail order', () => {
  it('top groups follow the old order; 设置, avatar and version button stay at the bottom', () => {
    const { getByRole } = render(
      <MemoryRouter initialEntries={['/browse']}>
        <TooltipProvider>
          <NavRail dueCount={0} update={{ state: 'none', pct: 0, onClick: noop }} version="1.2.3"
            hint="" collapsed={false} onTransitionEnd={noop} />
        </TooltipProvider>
      </MemoryRouter>
    )
    const nav = getByRole('navigation', { name: '主菜单' })
    const names = Array.from(nav.querySelectorAll('a, button')).map(
      (el) => el.getAttribute('aria-label') ?? el.textContent?.trim()
    )
    expect(names).toEqual(['浏览', '精选', '收藏', '资源', '本地', '生词', '复习', '设置', '我的', 'v1.2.3'])
  })
})

describe('TitleBar 打开 button', () => {
  it('opens the typed value like Enter; empty field does not call open', async () => {
    ;(window as unknown as { api: unknown }).api = { onWindowMaximizeChanged: () => () => {}, folderList: async () => [] }
    const { default: TitleBar } = await import('../src/renderer/src/components/TitleBar')
    const bridge = await import('../src/renderer/src/lib/browse-bridge')
    const open = vi.fn()
    bridge.registerBrowseActions({ open } as never)
    const view = render(
      <MemoryRouter initialEntries={['/browse']}>
        <TooltipProvider>
          <TitleBar showCaptions onToggleCaptions={noop} navCollapsed={false} onToggleNav={noop} />
        </TooltipProvider>
      </MemoryRouter>
    )
    const input = view.getByLabelText('地址栏') as HTMLInputElement
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: 'hello world' } })
    fireEvent.click(view.getByRole('button', { name: '打开' }))
    expect(open).toHaveBeenCalledWith('hello world')
    open.mockClear()
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '  ' } })
    fireEvent.click(view.getByRole('button', { name: '打开' }))
    expect(open).not.toHaveBeenCalled()
    bridge.registerBrowseActions(null)
  })
})
