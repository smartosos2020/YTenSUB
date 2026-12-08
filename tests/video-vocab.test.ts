import { describe, expect, it } from 'vitest'
import { videoVocab } from '../src/renderer/src/lib/video-vocab'
import type { VocabItem } from '../src/shared/types'

const item = (id: string, videoId: string, timestamp: number): VocabItem => ({
  id,
  text: id,
  translation: '',
  videoId,
  videoTitle: '',
  timestamp,
  sentence: '',
  addedAt: 0
})

describe('videoVocab', () => {
  const list = [item('late', 'a', 30), item('other', 'b', 1), item('early', 'a', 5)]

  it('keeps only the current video, sorted by timestamp', () => {
    expect(videoVocab(list, 'a').map((v) => v.timestamp)).toEqual([5, 30])
  })

  it('is empty without a video', () => {
    expect(videoVocab(list, null)).toEqual([])
  })
})
