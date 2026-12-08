// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_SETTINGS, type VocabItem } from '../src/shared/types'

const apiMock = vi.hoisted(() => ({
  settingsGet: vi.fn(),
  translate: vi.fn(),
  translateContext: vi.fn(),
  dictRank: vi.fn(),
  vocabAdd: vi.fn(),
  vocabRemove: vi.fn()
}))
const toastMock = vi.hoisted(() => vi.fn())

vi.mock('../src/renderer/src/api', () => ({ api: apiMock }))
vi.mock('../src/renderer/src/speech', () => ({ speakWord: vi.fn() }))
vi.mock('sonner', () => ({ toast: toastMock, Toaster: () => null }))

import { loadLemmatizer } from '../src/renderer/src/lemma'
import TranslatePopup from '../src/renderer/src/components/TranslatePopup'
import { TooltipProvider } from '../src/renderer/src/components/ui/tooltip'

const RESULT = { text: 'running', translation: 'n. 跑; vi. 跑步', phonetic: 'rʌn', source: 'local' }

function renderPopup(extra: Partial<Parameters<typeof TranslatePopup>[0]> = {}) {
  const onClose = vi.fn()
  const view = render(
    <TooltipProvider>
      <TranslatePopup
        text="running"
        rect={new DOMRect(10, 10, 40, 20)}
        sentence="He is running."
        video={{ videoId: 'v1', title: 'T' }}
        time={12.7}
        savedItem={null}
        onClose={onClose}
        {...extra}
      />
    </TooltipProvider>
  )
  return { ...view, onClose }
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  apiMock.settingsGet.mockResolvedValue({ ...DEFAULT_SETTINGS })
  apiMock.translate.mockResolvedValue(RESULT)
  apiMock.translateContext.mockResolvedValue(null)
  apiMock.dictRank.mockResolvedValue(null)
  apiMock.vocabAdd.mockResolvedValue(undefined)
  apiMock.vocabRemove.mockResolvedValue(undefined)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('TranslatePopup', () => {
  it('tier tag from rank', async () => {
    apiMock.dictRank.mockResolvedValue(4500)
    renderPopup()
    await flush()
    expect(screen.getByText('CET6')).toBeTruthy()
    cleanup()
    apiMock.dictRank.mockResolvedValue(1200)
    renderPopup()
    await flush()
    expect(screen.queryByText('CET6')).toBeNull()
  })

  it('parts of speech', async () => {
    renderPopup()
    await flush()
    expect(screen.getByText('n.')).toBeTruthy()
    expect(screen.getByText('v.')).toBeTruthy()
  })

  it('occurrences', async () => {
    renderPopup({ occurrences: 3 })
    await flush()
    expect(screen.getByText('本片出现 3 次')).toBeTruthy()
    cleanup()
    renderPopup({ occurrences: 0 })
    await flush()
    expect(screen.queryByText(/本片出现/)).toBeNull()
  })

  it('collect', async () => {
    await loadLemmatizer() // 真实的动态 import，需在启用假计时器前就绪
    vi.useFakeTimers()
    const { onClose } = renderPopup()
    await flush()
    fireEvent.click(screen.getByText('收入生词本'))
    await flush()
    await flush()
    expect(apiMock.vocabAdd).toHaveBeenCalledOnce()
    expect(apiMock.vocabAdd.mock.calls[0][0].text).toBe('run')
    expect(screen.getByText('已收入生词本')).toBeTruthy()
    expect(toastMock).toHaveBeenCalledWith('已收入生词本')
    expect(onClose).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(1200)
    })
    expect(onClose).toHaveBeenCalled()
  })

  it('remove', async () => {
    const savedItem = { id: 'abc', text: 'run' } as VocabItem
    renderPopup({ savedItem })
    await flush()
    fireEvent.click(screen.getByText('移出生词本'))
    await flush()
    expect(apiMock.vocabRemove).toHaveBeenCalledWith('abc')
    expect(screen.getByText('已移出生词本')).toBeTruthy()
  })

  it('auto collect is silent', async () => {
    apiMock.settingsGet.mockResolvedValue({ ...DEFAULT_SETTINGS, autoCollectWord: true })
    renderPopup()
    await flush()
    await flush()
    await flush()
    expect(apiMock.vocabAdd).toHaveBeenCalled()
    expect(toastMock).not.toHaveBeenCalled()
  })

  it('flips above the word when there is no room below', async () => {
    const spy = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(200)
    try {
      const bottomWord = new DOMRect(10, window.innerHeight - 60, 40, 20)
      const { container } = renderPopup({ rect: bottomWord })
      await flush()
      const card = container.querySelector<HTMLElement>('.translate-popup')!
      expect(card.style.top).toBe(`${bottomWord.top - 8 - 200}px`)
      cleanup()
      const { container: c2 } = renderPopup()
      await flush()
      // 上方有空间的老位置：词下方 8px
      expect(c2.querySelector<HTMLElement>('.translate-popup')!.style.top).toBe('38px')
    } finally {
      spy.mockRestore()
    }
  })

  it('outside click', async () => {
    const { onClose } = renderPopup()
    await flush()
    const word = document.createElement('span')
    word.className = 'word'
    document.body.appendChild(word)
    fireEvent.mouseDown(word)
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.mouseDown(document.body)
    expect(onClose).toHaveBeenCalled()
    word.remove()
  })
})
