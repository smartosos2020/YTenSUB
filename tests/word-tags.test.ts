import { describe, expect, it } from 'vitest'
import { countOccurrences, partsOfSpeech, wordTierFromRank } from '../src/shared/word-tags'

describe('wordTierFromRank', () => {
  it('maps rank to tier', () => {
    expect(wordTierFromRank(null)).toBeNull()
    expect(wordTierFromRank(undefined)).toBeNull()
    expect(wordTierFromRank(2999)).toBeNull()
    expect(wordTierFromRank(3000)).toBeNull()
    expect(wordTierFromRank(3001)).toBe('CET6')
    expect(wordTierFromRank(6000)).toBe('CET6')
    expect(wordTierFromRank(6001)).toBe('雅思')
  })
})

describe('partsOfSpeech', () => {
  it('normalizes and dedupes in order', () => {
    expect(partsOfSpeech('n. 跑; vi. 跑步; vt. 经营; a. 跑的')).toEqual(['n.', 'v.', 'adj.'])
    expect(partsOfSpeech('adv. 快速地')).toEqual(['adv.'])
    expect(partsOfSpeech('你好')).toEqual([])
    expect(partsOfSpeech('n. 书\nv. 预订')).toEqual(['n.', 'v.'])
  })
})

describe('countOccurrences', () => {
  const map: Record<string, string> = { runs: 'run', running: 'run' }
  const lemmaOf = (w: string) => map[w] ?? w
  const cues = ['I run fast', 'He runs. Run!', 'nothing'].map((text) => ({ text }))
  it('counts word tokens by lemma', () => {
    expect(countOccurrences(cues, 'run', lemmaOf)).toBe(3)
    expect(countOccurrences(cues, 'Running', lemmaOf)).toBe(3)
  })
  it('counts sentences for phrases', () => {
    expect(countOccurrences(cues, 'run fast', lemmaOf)).toBe(1)
  })
})
