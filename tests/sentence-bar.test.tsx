// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react'
import type { Cue } from '../src/shared/captions'
import type { PlayerPort } from '../src/shared/sentence-nav'
import { TEXT_ENTRY_SELECTOR } from '../src/shared/watch-shortcuts'
import { useSentenceControls, type SentenceControls } from '../src/renderer/src/hooks/useSentenceControls'
import { useWatchShortcuts } from '../src/renderer/src/hooks/useWatchShortcuts'
import { SentenceBar } from '../src/renderer/src/components/watch/SentenceBar'
import { TooltipProvider } from '../src/renderer/src/components/ui/tooltip'

afterEach(cleanup)

const cues: Cue[] = [
  { start: 0, dur: 2, text: 'one' },
  { start: 3, dur: 2, text: 'two' },
  { start: 6, dur: 2, text: 'three' }
]

function makePort() {
  return {
    seek: vi.fn<PlayerPort['seek']>(),
    togglePlay: vi.fn<PlayerPort['togglePlay']>(),
    setRate: vi.fn<PlayerPort['setRate']>()
  }
}

describe('useSentenceControls', () => {
  it('keeps method identities across renders', () => {
    const { result, rerender } = renderHook(({ port }) => useSentenceControls(cues, port), {
      initialProps: { port: makePort() }
    })
    const { toggleLoop, next, onTick } = result.current
    rerender({ port: makePort() })
    expect(result.current.toggleLoop).toBe(toggleLoop)
    expect(result.current.next).toBe(next)
    expect(result.current.onTick).toBe(onTick)
  })

  it('reflects ticks in its state', () => {
    const { result } = renderHook(() => useSentenceControls(cues, makePort()))
    act(() => result.current.onTick({ time: 4, rate: 1.25, paused: false }))
    expect(result.current.rate).toBe(1.25)
    expect(result.current.playing).toBe(true)
    expect(result.current.progress.n).toBe(2)
    expect(result.current.progress.total).toBe(3)
  })

  it('drives the latest port', () => {
    const first = makePort()
    const latest = makePort()
    const { result, rerender } = renderHook(({ port }) => useSentenceControls(cues, port), {
      initialProps: { port: first }
    })
    rerender({ port: latest })
    act(() => result.current.next())
    expect(first.seek).not.toHaveBeenCalled()
    expect(latest.seek).toHaveBeenCalledWith(3)
  })
})

function fakeControls(over: Partial<SentenceControls> = {}): SentenceControls {
  return {
    looping: false,
    rate: 1,
    playing: true,
    progress: { n: 2, total: 3 },
    onTick: vi.fn(),
    toggleLoop: vi.fn(),
    prev: vi.fn(),
    next: vi.fn(),
    seekTo: vi.fn(),
    togglePlay: vi.fn(),
    setRate: vi.fn(),
    toggleSlow: vi.fn(),
    newVideo: vi.fn(),
    ...over
  }
}

function renderBar(controls: SentenceControls, disabled = false): ReturnType<typeof render> {
  return render(
    <TooltipProvider>
      <SentenceBar controls={controls} disabled={disabled} />
    </TooltipProvider>
  )
}

describe('SentenceBar', () => {
  it('shows the sentence progress and the shortcut hint', () => {
    const view = renderBar(fakeControls())
    expect(view.getByText('第 2 / 3 句')).toBeTruthy()
    expect(view.getByText('Space 播放 · ↑↓ 切句 · R 循环 · S 慢放')).toBeTruthy()
  })

  it('hides the progress when there are no sentences', () => {
    const view = renderBar(fakeControls({ progress: { n: 0, total: 0 } }))
    expect(view.queryByText(/^第 /)).toBeNull()
  })

  it('wires the buttons to the controls', () => {
    const controls = fakeControls()
    const view = renderBar(controls)
    fireEvent.click(view.getByRole('button', { name: '下一句' }))
    expect(controls.next).toHaveBeenCalledOnce()
    fireEvent.click(view.getByRole('button', { name: '上一句' }))
    expect(controls.prev).toHaveBeenCalledOnce()
    fireEvent.click(view.getByRole('button', { name: '暂停' }))
    expect(controls.togglePlay).toHaveBeenCalledOnce()
    fireEvent.click(view.getByRole('button', { name: '单句循环当前字幕' }))
    expect(controls.toggleLoop).toHaveBeenCalledOnce()
    fireEvent.click(view.getByRole('radio', { name: '0.75×' }))
    expect(controls.setRate).toHaveBeenCalledWith(0.75)
  })

  it('buttons do not take focus on mouse down', () => {
    const view = renderBar(fakeControls())
    expect(fireEvent.mouseDown(view.getByRole('button', { name: '单句循环当前字幕' }))).toBe(false)
    expect(fireEvent.mouseDown(view.getByRole('radio', { name: '1.25×' }))).toBe(false)
  })

  it('reflects loop, play and rate state', () => {
    const view = renderBar(fakeControls({ looping: true, playing: false, rate: 1.25 }))
    expect(view.getByRole('button', { name: '关闭单句循环' }).getAttribute('aria-pressed')).toBe('true')
    expect(view.getByRole('button', { name: '播放' })).toBeTruthy()
    expect(view.getByRole('radio', { name: '1.25×' }).getAttribute('aria-checked')).toBe('true')
  })

  it('leaves no preset selected for a rate outside the presets', () => {
    const view = renderBar(fakeControls({ rate: 1.5 }))
    for (const name of ['0.75×', '1×', '1.25×']) {
      expect(view.getByRole('radio', { name }).getAttribute('aria-checked')).toBe('false')
    }
  })

  it('the ⋯ menu lists the extra rates, ticks the current one and sets the picked one', async () => {
    const controls = fakeControls({ rate: 1.5 })
    const view = renderBar(controls)
    fireEvent.keyDown(view.getByRole('button', { name: '更多倍速' }), { key: 'Enter' })
    const items = await view.findAllByRole('menuitemcheckbox')
    expect(items.map((el) => el.textContent)).toEqual(['0.5×', '1.5×', '1.75×', '2×'])
    expect(items.map((el) => el.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false', 'false'])
    fireEvent.click(view.getByRole('menuitemcheckbox', { name: '2×' }))
    expect(controls.setRate).toHaveBeenCalledWith(2)
  })

  it('playDisabled disables only the play button', () => {
    const view = render(
      <TooltipProvider>
        <SentenceBar controls={fakeControls({ playing: false })} disabled={false} playDisabled />
      </TooltipProvider>
    )
    expect((view.getByRole('button', { name: '播放' }) as HTMLButtonElement).disabled).toBe(true)
    expect((view.getByRole('button', { name: '下一句' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('disables sentence navigation and loop without captions, keeps play and rate', () => {
    const view = renderBar(fakeControls({ progress: { n: 0, total: 0 } }), true)
    expect((view.getByRole('button', { name: '上一句' }) as HTMLButtonElement).disabled).toBe(true)
    expect((view.getByRole('button', { name: '下一句' }) as HTMLButtonElement).disabled).toBe(true)
    expect((view.getByRole('button', { name: '单句循环当前字幕' }) as HTMLButtonElement).disabled).toBe(true)
    expect((view.getByRole('button', { name: '暂停' }) as HTMLButtonElement).disabled).toBe(false)
    expect((view.getByRole('radio', { name: '1×' }) as HTMLButtonElement).disabled).toBe(false)
    expect((view.getByRole('button', { name: '更多倍速' }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('useWatchShortcuts', () => {
  function mount() {
    const handlers = {
      'toggle-play': vi.fn(),
      'back-5': vi.fn(),
      'forward-5': vi.fn(),
      prev: vi.fn(),
      next: vi.fn(),
      'toggle-loop': vi.fn(),
      'toggle-slow': vi.fn()
    }
    const hook = renderHook(() => useWatchShortcuts({ active: true, handlers }))
    return { handlers, hook }
  }

  it('runs the action and prevents the default', () => {
    const { handlers, hook } = mount()
    expect(fireEvent.keyDown(document.body, { key: 'ArrowDown' })).toBe(false)
    expect(handlers.next).toHaveBeenCalledOnce()
    hook.unmount()
  })

  it('skips keys another handler already consumed', () => {
    const { handlers, hook } = mount()
    const consume = (e: Event): void => e.preventDefault()
    document.body.addEventListener('keydown', consume)
    fireEvent.keyDown(document.body, { key: 'ArrowDown' })
    document.body.removeEventListener('keydown', consume)
    expect(handlers.next).not.toHaveBeenCalled()
    hook.unmount()
  })

  it('skips keys typed inside a menu (typeahead r / s)', () => {
    const { handlers, hook } = mount()
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    const item = document.createElement('div')
    item.setAttribute('role', 'menuitemcheckbox')
    menu.appendChild(item)
    document.body.appendChild(menu)
    fireEvent.keyDown(item, { key: 'r' })
    fireEvent.keyDown(item, { key: 's' })
    menu.remove()
    expect(handlers['toggle-loop']).not.toHaveBeenCalled()
    expect(handlers['toggle-slow']).not.toHaveBeenCalled()
    hook.unmount()
  })
})

describe('TEXT_ENTRY_SELECTOR', () => {
  it('matches text entry elements only', () => {
    const editable = document.createElement('div')
    editable.setAttribute('contenteditable', 'true')
    const bare = document.createElement('div')
    bare.setAttribute('contenteditable', '')
    expect(editable.matches(TEXT_ENTRY_SELECTOR)).toBe(true)
    expect(bare.matches(TEXT_ENTRY_SELECTOR)).toBe(true)
    expect(document.createElement('input').matches(TEXT_ENTRY_SELECTOR)).toBe(true)
    expect(document.createElement('div').matches(TEXT_ENTRY_SELECTOR)).toBe(false)
    expect(document.createElement('button').matches(TEXT_ENTRY_SELECTOR)).toBe(false)
  })
})
