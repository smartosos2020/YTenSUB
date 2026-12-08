// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { DEFAULT_SETTINGS, type VocabItem } from '../src/shared/types'

const word = (id: string, text: string, translation: string): VocabItem => ({
  id,
  text,
  translation,
  videoId: 'v1',
  videoTitle: 'Video',
  timestamp: 12,
  sentence: `I like ${text} a lot`,
  addedAt: 1
})

const apiMock = vi.hoisted(() => ({
  settingsGet: vi.fn(),
  vocabList: vi.fn(),
  vocabReview: vi.fn(async () => {}),
  statsGet: vi.fn(async () => ({})),
  vocabVisualGet: vi.fn(async () => null),
  openExternal: vi.fn()
}))

vi.mock('../src/renderer/src/api', () => ({
  api: apiMock,
  SETTINGS_CHANGED_EVENT: 'settings-changed',
  VOCAB_CHANGED_EVENT: 'vocab-changed'
}))
vi.mock('../src/shared/review', async (orig) => {
  const real = await orig<typeof import('../src/shared/review')>()
  // 固定顺序，便于断言
  return { ...real, shuffle: <T,>(a: readonly T[]): T[] => [...a] }
})

import { TooltipProvider } from '../src/renderer/src/components/ui/tooltip'
import ReviewPage from '../src/renderer/src/pages/ReviewPage'

beforeAll(() => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  }))
})

beforeEach(() => {
  vi.clearAllMocks()
  apiMock.settingsGet.mockResolvedValue({ ...DEFAULT_SETTINGS, reviewImages: false })
  apiMock.vocabList.mockResolvedValue([word('a', 'apple', '苹果'), word('b', 'banana', '香蕉')])
})
afterEach(cleanup)

async function mount(): Promise<void> {
  render(
    <MemoryRouter>
      <TooltipProvider>
        <ReviewPage />
      </TooltipProvider>
    </MemoryRouter>
  )
  await act(async () => {})
}

const key = (k: string): void => {
  fireEvent.keyDown(window, { key: k })
}

describe('ReviewPage', () => {
  it('hides the answer until the card is flipped with Space', async () => {
    await mount()
    expect(screen.getByText('apple')).toBeTruthy()
    expect(screen.queryByText('苹果')).toBeNull()
    key(' ')
    expect(screen.getByText('苹果')).toBeTruthy()
  })

  it('→ grades known with the shared rule and moves on', async () => {
    await mount()
    key('ArrowRight')
    expect(apiMock.vocabReview).toHaveBeenCalledWith('a', 0)
    expect(screen.getByText('banana')).toBeTruthy()
    expect(screen.getByText('2 / 2')).toBeTruthy()
  })

  it('shows a summary and practice round does not write the schedule', async () => {
    await mount()
    key('ArrowLeft')
    key('ArrowRight')
    await act(async () => {})
    expect(screen.getByText('全部复习完了')).toBeTruthy()
    expect(apiMock.vocabReview).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: /再来一轮/ }))
    expect(screen.getByText('apple')).toBeTruthy()
    key('ArrowRight')
    await act(async () => {})
    expect(apiMock.vocabReview).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('button', { name: /再来一轮/ })).toBeNull()
  })

  it('ignores keys typed into inputs', async () => {
    await mount()
    const input = document.createElement('input')
    document.body.appendChild(input)
    fireEvent.keyDown(input, { key: 'ArrowRight' })
    expect(apiMock.vocabReview).not.toHaveBeenCalled()
    input.remove()
  })
})
