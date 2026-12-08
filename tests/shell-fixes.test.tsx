// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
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

describe('NavRail link classes', () => {
  it('settings link has a static class string with aria-current variants', () => {
    const { getByLabelText } = render(
      <MemoryRouter initialEntries={['/settings']}>
        <TooltipProvider>
          <NavRail dueCount={120} update={{ state: 'none', pct: 0, onClick: noop }} collapsed={false}
            onTransitionEnd={noop} />
        </TooltipProvider>
      </MemoryRouter>
    )
    const cls = getByLabelText('设置').className
    expect(cls).toContain('aria-[current=page]:bg-brand-soft')
    expect(cls).not.toContain('=>')
  })
})
