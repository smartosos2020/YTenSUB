import { describe, it, expect, vi } from 'vitest'
import { runInNewContext } from 'node:vm'
import type { Cue } from '../src/shared/captions'
import {
  anchorCue,
  stepCue,
  loopStep,
  cycleRate,
  toggleSlow,
  sentenceProgress,
  formatClock,
  createSentenceController,
  JUMP_TOLERANCE
} from '../src/shared/sentence-nav'
import { rateScript } from '../src/shared/player-scripts'

const cues: Cue[] = [
  { start: 0, dur: 2, text: 'a' },
  { start: 3, dur: 2, text: 'b' },
  { start: 10, dur: 0.1, text: 'c' }
]

describe('anchorCue', () => {
  it('finds the last cue starting at or before time', () => {
    expect(anchorCue(cues, 1)).toBe(0)
    expect(anchorCue(cues, 7)).toBe(1)
    expect(anchorCue(cues, -1)).toBe(-1)
    expect(anchorCue(cues, 100)).toBe(2)
  })
})

describe('stepCue', () => {
  it('handles the basic cases', () => {
    expect(stepCue(cues, 1, 1)).toBe(1)
    expect(stepCue(cues, 4, -1)).toBe(0)
    expect(stepCue(cues, -1, 1)).toBe(0)
    expect(stepCue(cues, 100, 1)).toBe(2)
    expect(stepCue([], 1, 1)).toBeNull()
  })
  it('gap: ↓ goes to the next cue, ↑ replays the cue just finished', () => {
    expect(stepCue(cues, 7, 1)).toBe(2)
    expect(stepCue(cues, 7, -1)).toBe(1)
  })
})

describe('loopStep', () => {
  it('basic cases', () => {
    expect(loopStep(cues, 1, 4)).toEqual({ loopIdx: 1, seekTo: null })
    expect(loopStep(cues, 1, 5.1)).toEqual({ loopIdx: 1, seekTo: null })
    expect(loopStep(cues, 1, 5.2)).toEqual({ loopIdx: 1, seekTo: 3 })
    expect(loopStep(cues, 2, 10.5)).toEqual({ loopIdx: 2, seekTo: null })
    expect(loopStep(cues, 2, 10.6)).toEqual({ loopIdx: 2, seekTo: 10 })
  })
  it('re-anchors after the user jumps away, and handles edges', () => {
    expect(loopStep(cues, 1, 1)).toEqual({ loopIdx: 0, seekTo: null })
    expect(loopStep(cues, 0, 7)).toEqual({ loopIdx: 1, seekTo: 3 })
    expect(loopStep(cues, -1, 4)).toEqual({ loopIdx: 1, seekTo: null })
    expect(loopStep([], 0, 1)).toEqual({ loopIdx: -1, seekTo: null })
  })
})

describe('rate helpers', () => {
  it('cycleRate', () => {
    expect(cycleRate(0.75)).toBe(1)
    expect(cycleRate(1)).toBe(1.25)
    expect(cycleRate(1.25)).toBe(0.75)
    expect(cycleRate(2)).toBe(1)
  })
  it('toggleSlow', () => {
    expect(toggleSlow(1)).toBe(0.75)
    expect(toggleSlow(0.75)).toBe(1)
    expect(toggleSlow(1.5)).toBe(0.75)
  })
})

describe('sentenceProgress / formatClock', () => {
  it('sentenceProgress', () => {
    expect(sentenceProgress(cues, 4)).toEqual({ n: 2, total: 3 })
    expect(sentenceProgress(cues, -1)).toEqual({ n: 0, total: 3 })
    expect(sentenceProgress([], 0)).toEqual({ n: 0, total: 0 })
  })
  it('formatClock', () => {
    expect(formatClock(65)).toBe('1:05')
    expect(formatClock(3723)).toBe('1:02:03')
    expect(formatClock(0)).toBe('0:00')
    expect(formatClock(59.9)).toBe('0:59')
  })
})

function makeController() {
  const port = { seek: vi.fn(), togglePlay: vi.fn(), setRate: vi.fn() }
  const c = createSentenceController(port)
  c.setCues(cues)
  return { port, c }
}

describe('createSentenceController', () => {
  it('next while looping moves the loop', () => {
    const { port, c } = makeController()
    c.onTick({ time: 1 })
    c.toggleLoop()
    c.next()
    expect(port.seek).toHaveBeenCalledWith(3)
    c.onTick({ time: 5.3 })
    expect(port.seek).toHaveBeenLastCalledWith(3)
    expect(port.seek).not.toHaveBeenCalledWith(0)
  })
  it('prev while looping moves the loop', () => {
    const { port, c } = makeController()
    c.onTick({ time: 4 })
    c.toggleLoop()
    c.prev()
    expect(port.seek).toHaveBeenCalledWith(0)
    port.seek.mockClear()
    c.onTick({ time: 0.1 })
    c.onTick({ time: 2.2 })
    expect(port.seek).toHaveBeenCalledWith(0)
  })
  it('seekTo while looping re-anchors', () => {
    const { port, c } = makeController()
    c.onTick({ time: 1 })
    c.toggleLoop()
    c.seekTo(10)
    c.onTick({ time: 10.6 })
    expect(port.seek).toHaveBeenLastCalledWith(10)
  })
  it('loop off never snaps back', () => {
    const { port, c } = makeController()
    c.onTick({ time: 5.3 })
    expect(port.seek).not.toHaveBeenCalled()
  })
  it('newVideo resets rate once', () => {
    const { port, c } = makeController()
    c.setRate(1.25)
    port.setRate.mockClear()
    c.newVideo()
    c.onTick({ time: 0, rate: 1.25 })
    expect(port.setRate).toHaveBeenCalledWith(1)
    expect(c.getState().rate).toBe(1)
    port.setRate.mockClear()
    c.onTick({ time: 1, rate: 1.25 })
    expect(c.getState().rate).toBe(1.25)
    expect(port.setRate).not.toHaveBeenCalled()
  })
  it('user rate after newVideo is kept', () => {
    const { port, c } = makeController()
    c.newVideo()
    c.setRate(1.25)
    c.onTick({ time: 1, rate: 1.25 })
    expect(c.getState().rate).toBe(1.25)
    expect(port.setRate).not.toHaveBeenCalledWith(1)
  })
  it('user rate after newVideo is kept when the port reports it synchronously', () => {
    // 本地 <video>：设置 playbackRate 时 ratechange 可能在 setRate 里同步回调 onTick
    const port = { seek: vi.fn(), togglePlay: vi.fn(), setRate: vi.fn((rate: number) => c.onTick({ time: 1, rate })) }
    const c = createSentenceController(port)
    c.setCues(cues)
    c.newVideo()
    c.setRate(0.75)
    expect(port.setRate).toHaveBeenCalledTimes(1)
    expect(c.getState().rate).toBe(0.75)
  })
  it('newVideo then a tick already at rate 1 just adopts 1', () => {
    const { port, c } = makeController()
    c.newVideo()
    c.onTick({ time: 0, rate: 1 })
    expect(port.setRate).not.toHaveBeenCalled()
    c.onTick({ time: 1, rate: 1.5 })
    expect(c.getState().rate).toBe(1.5)
  })
  it('stale tick after next does not cancel navigation while looping', () => {
    const { port, c } = makeController()
    c.onTick({ time: 4 })
    c.toggleLoop()
    c.next()
    expect(port.seek).toHaveBeenLastCalledWith(10)
    port.seek.mockClear()
    c.onTick({ time: 5.3 })
    expect(port.seek).not.toHaveBeenCalled()
    c.onTick({ time: 10.1 })
    expect(c.getState().progress.n).toBe(3)
  })
  it('seek that never lands is abandoned after 3 stale ticks', () => {
    const { port, c } = makeController()
    c.onTick({ time: 4 })
    c.toggleLoop()
    c.next()
    port.seek.mockClear()
    c.onTick({ time: 4.0 })
    c.onTick({ time: 4.0 })
    c.onTick({ time: 4.0 })
    expect(port.seek).not.toHaveBeenCalled()
    c.onTick({ time: 5.3 })
    expect(port.seek).toHaveBeenCalledWith(3)
  })
  describe('user jumps while looping (fake clock)', () => {
    // 相邻两句：循环第一句时，拖到第二句的位置仍在第一句的宽限窗口里
    const adjacent: Cue[] = [
      { start: 10, dur: 3.5, text: 'x' },
      { start: 13.5, dur: 3.5, text: 'y' }
    ]
    function looped(startAt: number) {
      let now = 0
      const port = { seek: vi.fn(), togglePlay: vi.fn(), setRate: vi.fn() }
      const c = createSentenceController(port, () => now)
      c.setCues(adjacent)
      c.onTick({ time: startAt, rate: 1, paused: false })
      c.toggleLoop()
      /** 时钟前进 ms 后报一个 tick */
      const tick = (time: number, ms = 300, paused = false): void => {
        now += ms
        c.onTick({ time, rate: 1, paused })
      }
      return { port, c, tick }
    }

    it('dragging into the next cue makes the loop follow, no seek back', () => {
      const { port, tick } = looped(11)
      tick(11.3)
      tick(11.6)
      tick(14.0) // 用户把进度条拖到第二句
      expect(port.seek).not.toHaveBeenCalled()
      tick(14.3)
      tick(16.8, 2500)
      expect(port.seek).not.toHaveBeenCalled()
      tick(17.2, 400) // 第二句自然播完：回到第二句句首
      expect(port.seek).toHaveBeenCalledTimes(1)
      expect(port.seek).toHaveBeenLastCalledWith(13.5)
    })

    it('natural playback past the end still snaps back', () => {
      const { port, tick } = looped(12.9)
      tick(13.2)
      tick(13.5)
      expect(port.seek).not.toHaveBeenCalled()
      tick(13.8)
      expect(port.seek).toHaveBeenCalledWith(10)
    })

    it('paused ticks never count as a jump when time is unchanged', () => {
      const { port, tick } = looped(13.0)
      tick(13.3)
      tick(13.6)
      tick(13.6, 300, true)
      tick(13.6, 5000, true)
      tick(13.6, 5000, true)
      expect(port.seek).not.toHaveBeenCalled()
      tick(13.9) // 恢复播放越过句尾：仍循环原来那句
      expect(port.seek).toHaveBeenCalledWith(10)
    })

    it('exports the tolerance', () => {
      expect(JUMP_TOLERANCE).toBe(1)
    })
  })
  it('seekTo updates progress immediately', () => {
    const { c } = makeController()
    c.seekTo(10)
    expect(c.getState().progress.n).toBe(3)
  })
  it('toggleSlow', () => {
    const { port, c } = makeController()
    c.toggleSlow()
    expect(c.getState().rate).toBe(0.75)
    expect(port.setRate).toHaveBeenLastCalledWith(0.75)
    c.toggleSlow()
    expect(c.getState().rate).toBe(1)
  })
  it('state identity', () => {
    const { c } = makeController()
    const fn = vi.fn()
    c.subscribe(fn)
    c.onTick({ time: 4, rate: 1, paused: false })
    const s = c.getState()
    c.onTick({ time: 4, rate: 1, paused: false })
    expect(c.getState()).toBe(s)
    expect(fn).toHaveBeenCalledTimes(1)
  })
  it('empty cues', () => {
    const port = { seek: vi.fn(), togglePlay: vi.fn(), setRate: vi.fn() }
    const c = createSentenceController(port)
    c.setCues([])
    c.prev()
    c.next()
    expect(port.seek).not.toHaveBeenCalled()
    expect(c.getState().progress).toEqual({ n: 0, total: 0 })
  })
})

describe('rateScript', () => {
  it('uses movie_player.setPlaybackRate when present', () => {
    const spy = vi.fn()
    runInNewContext(rateScript(1.25), {
      document: {
        getElementById: () => ({ setPlaybackRate: spy }),
        querySelector: () => null
      }
    })
    expect(spy).toHaveBeenCalledWith(1.25)
  })
  it('falls back to the video element', () => {
    const video = { playbackRate: 1 }
    const result = runInNewContext(rateScript(1.25), {
      document: { getElementById: () => null, querySelector: () => video }
    })
    expect(video.playbackRate).toBe(1.25)
    expect(result).toBe(true)
  })
  it('treats NaN as 1 and clamps large values', () => {
    const video = { playbackRate: 2 }
    const ctx = { document: { getElementById: () => null, querySelector: () => video } }
    runInNewContext(rateScript(NaN), ctx)
    expect(video.playbackRate).toBe(1)
    runInNewContext(rateScript(99), ctx)
    expect(video.playbackRate).toBe(16)
  })
})
