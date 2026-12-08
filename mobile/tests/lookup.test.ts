import { describe, expect, it } from 'vitest'
import { highlightParts, markReplayed, openLookup, shouldResume } from '../src/lib/lookup'

describe('openLookup', () => {
  it('首次打开：取字幕句起点，按暂停状态记录是否在播放', () => {
    const s = openLookup(null, 'run', { idx: 2, start: 3, text: 'I run' }, { time: 4, paused: false })
    expect(s).toMatchObject({ word: 'run', cueIdx: 2, time: 3, sentence: 'I run', wasPlaying: true, replayed: false })
  })
  it('面板开着再查词：沿用打开前的播放状态，重听标记重置', () => {
    const prev = openLookup(null, 'run', { idx: 2, start: 3, text: 'I run' }, { time: 4, paused: false })
    const s = openLookup(markReplayed(prev), 'go', { idx: 3, start: 5, text: 'go on' }, { time: 6, paused: true })
    expect(s.wasPlaying).toBe(true)
    expect(s.replayed).toBe(false)
  })
  it('没有字幕句：cueIdx 为 -1，时间取当前进度', () => {
    const s = openLookup(null, 'run', null, { time: 9, paused: true })
    expect(s).toMatchObject({ cueIdx: -1, time: 9, sentence: '', wasPlaying: false })
  })
})

describe('shouldResume', () => {
  it('打开前就暂停：不恢复', () => {
    expect(shouldResume(openLookup(null, 'a', null, { time: 0, paused: true }))).toBe(false)
  })
  it('重听过：不恢复', () => {
    expect(shouldResume(markReplayed(openLookup(null, 'a', null, { time: 0, paused: false })))).toBe(false)
  })
  it('打开前在播放且没重听：恢复', () => {
    expect(shouldResume(openLookup(null, 'a', null, { time: 0, paused: false }))).toBe(true)
  })
})

describe('highlightParts', () => {
  it('不区分大小写、按词边界命中全部', () => {
    expect(highlightParts('Run, run! Running', 'run')).toEqual([
      { text: 'Run', hit: true },
      { text: ', ', hit: false },
      { text: 'run', hit: true },
      { text: '! Running', hit: false }
    ])
  })
  it('空句子得到空数组', () => {
    expect(highlightParts('', 'run')).toEqual([])
  })
  it('单词含正则特殊字符不抛错', () => {
    expect(() => highlightParts('a.b c', 'a.b')).not.toThrow()
  })
})
