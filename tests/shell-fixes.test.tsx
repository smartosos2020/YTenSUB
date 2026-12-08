// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { ComponentProps } from 'react'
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
          <TooltipProvider>
            <SubtitlePanel cues={list} windowed activeIdx={5} hasCaptions onSeek={noop}
              onWordSelect={noop} showZh={false} zhLines={null} zhLoading={false}
              onShowZhChange={noop} knownWords={new Set()} savedTranslations={new Map()}
              hasZhNative={false} zhOffset={0}
              onZhOffset={noop} onExport={noop} />
          </TooltipProvider>
        )
      ).not.toThrow()
    })
  }
})

const threeCues = [
  { start: 0, dur: 1, text: 'one' },
  { start: 2, dur: 1, text: 'two' },
  { start: 4, dur: 1, text: 'three' }
]

function renderPanel(over: Partial<ComponentProps<typeof SubtitlePanel>> = {}) {
  return render(
    <TooltipProvider>
      <SubtitlePanel cues={threeCues} activeIdx={1} hasCaptions onSeek={noop}
        onWordSelect={noop} showZh={false} zhLines={null} zhLoading={false}
        onShowZhChange={noop} knownWords={new Set()} savedTranslations={new Map()}
        hasZhNative={false} zhOffset={0} onZhOffset={noop} onExport={noop} {...over} />
    </TooltipProvider>
  )
}

describe('SubtitlePanel list and toolbar', () => {
  // jsdom 没有 scrollIntoView（非虚拟列表换句时会调用）
  Element.prototype.scrollIntoView ??= vi.fn()

  it('marks the current sentence with aria-current and earlier ones as played', () => {
    const { container } = renderPanel()
    const rows = [...container.querySelectorAll('[data-cue-idx]')]
    expect(rows.map((r) => r.getAttribute('aria-current'))).toEqual([null, 'true', null])
    expect(rows.map((r) => r.getAttribute('data-played'))).toEqual(['true', null, null])
  })

  it('the 英 / 双 toggle switches Chinese subtitles on', () => {
    const onShowZhChange = vi.fn()
    const view = renderPanel({ onShowZhChange })
    expect(view.getByRole('radio', { name: '英' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(view.getByRole('radio', { name: '双' }))
    expect(onShowZhChange).toHaveBeenCalledWith(true)
  })

  it('the toggle and export are disabled without cues', () => {
    const view = renderPanel({ cues: [] })
    expect((view.getByRole('radio', { name: '双' }) as HTMLButtonElement).disabled).toBe(true)
    expect((view.getByRole('button', { name: '导出双语字幕（SRT）' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('export calls onExport', () => {
    const onExport = vi.fn()
    const view = renderPanel({ onExport })
    fireEvent.click(view.getByRole('button', { name: '导出双语字幕（SRT）' }))
    expect(onExport).toHaveBeenCalledTimes(1)
  })

  it('the ⋯ menu nudges the Chinese track and stays hidden when it has nothing to show', async () => {
    expect(renderPanel({ showZh: true }).queryByRole('button', { name: '更多' })).toBeNull()
    cleanup()
    const onZhOffset = vi.fn()
    const view = renderPanel({ showZh: true, hasZhNative: true, zhOffset: 0.5, onZhOffset })
    fireEvent.keyDown(view.getByRole('button', { name: '更多' }), { key: 'Enter' })
    expect(await view.findByText('当前 +0.5s')).toBeTruthy()
    fireEvent.click(view.getByRole('menuitem', { name: '+0.5s' }))
    expect(onZhOffset).toHaveBeenCalledWith(0.5)
    fireEvent.click(view.getByRole('menuitem', { name: '−0.5s' }))
    expect(onZhOffset).toHaveBeenCalledWith(-0.5)
  })

  it('extraMenu content shows up in the ⋯ menu', async () => {
    const view = renderPanel({ extraMenu: <div>英文字幕偏移</div> })
    fireEvent.keyDown(view.getByRole('button', { name: '更多' }), { key: 'Enter' })
    expect(await view.findByText('英文字幕偏移')).toBeTruthy()
  })

  it('shows a skeleton instead of the empty copy while extracting', () => {
    const view = renderPanel({ cues: [], loading: true })
    expect(view.getByLabelText('字幕加载中')).toBeTruthy()
    expect(view.queryByText('打开一个视频，字幕会显示在这里')).toBeNull()
  })

  it('empty copy distinguishes no video from no English captions', () => {
    expect(renderPanel({ cues: [] }).getByText('打开一个视频，字幕会显示在这里')).toBeTruthy()
    cleanup()
    expect(renderPanel({ cues: [], hasCaptions: false }).getByText('该视频没有英文字幕')).toBeTruthy()
  })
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
  it('top groups follow the old order plus 跟读; 设置, avatar and version button stay at the bottom', () => {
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
    expect(names).toEqual(['浏览', '精选', '收藏', '资源', '本地', '生词', '复习', '跟读', '设置', '我的', 'v1.2.3'])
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
