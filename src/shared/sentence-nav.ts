/**
 * 句子导航、单句循环、倍速与播控控制器（框架无关）。桌面句子栏与手机句子胶囊共用。
 */
import { findActiveCueIndex, type Cue } from './captions'

export const LOOP_TAIL = 0.15
export const MIN_CUE_DUR = 0.4
export const RATE_PRESETS = [0.75, 1, 1.25] as const
export const MORE_RATES = [0.5, 1.5, 1.75, 2] as const
export const SLOW_RATE = 0.75

/** 最后一个 start <= time 的下标，没有则 -1（不看尾部宽限） */
export function anchorCue(cues: Cue[], time: number): number {
  let lo = 0
  let hi = cues.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (cues[mid].start <= time) {
      ans = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return ans
}

/** 上一句 / 下一句的目标下标；没有字幕返回 null */
export function stepCue(cues: Cue[], time: number, dir: 1 | -1): number | null {
  if (cues.length === 0) return null
  const a = anchorCue(cues, time)
  if (dir === 1) return a < 0 ? 0 : Math.min(cues.length - 1, a + 1)
  const active = findActiveCueIndex(cues, time)
  if (active >= 0) return Math.max(0, active - 1)
  return Math.max(0, a)
}

function cueEnd(cue: Cue): number {
  return cue.start + Math.max(cue.dur, MIN_CUE_DUR)
}

/** 单句循环的一步：返回应循环的句子下标，以及需要回跳时的目标时间 */
export function loopStep(
  cues: Cue[],
  loopIdx: number,
  time: number
): { loopIdx: number; seekTo: number | null } {
  let i = loopIdx >= 0 && loopIdx < cues.length ? loopIdx : anchorCue(cues, time)
  if (i < 0) return { loopIdx: -1, seekTo: null }
  let end = cueEnd(cues[i])
  if (time < cues[i].start - 0.5 || time > end + 1.5) {
    i = anchorCue(cues, time)
    if (i < 0) return { loopIdx: -1, seekTo: null }
    end = cueEnd(cues[i])
  }
  return { loopIdx: i, seekTo: time > end + LOOP_TAIL ? cues[i].start : null }
}

/** 0.75→1→1.25→0.75；不在预设里→1 */
export function cycleRate(rate: number): number {
  const i = (RATE_PRESETS as readonly number[]).indexOf(rate)
  return i < 0 ? 1 : RATE_PRESETS[(i + 1) % RATE_PRESETS.length]
}

/** 0.75→1；其余→0.75 */
export function toggleSlow(rate: number): number {
  return rate === SLOW_RATE ? 1 : SLOW_RATE
}

export function sentenceProgress(cues: Cue[], time: number): { n: number; total: number } {
  return { n: anchorCue(cues, time) + 1, total: cues.length }
}

export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

export interface PlayerPort {
  seek(time: number): void
  togglePlay(): void
  setRate(rate: number): void
}

export interface ControllerState {
  looping: boolean
  rate: number
  playing: boolean
  progress: { n: number; total: number }
}

export interface SentenceController {
  getState(): ControllerState
  subscribe(fn: () => void): () => void
  setCues(cues: Cue[]): void
  onTick(t: { time: number; rate?: number; paused?: boolean }): void
  toggleLoop(): void
  prev(): void
  next(): void
  seekTo(time: number): void
  togglePlay(): void
  setRate(rate: number): void
  toggleSlow(): void
  newVideo(): void
}

/** 循环中，tick 的播放位置偏离"上一 tick + 按倍速流逝的时间"超过这么多秒，就当作用户自己拖了进度 */
export const JUMP_TOLERANCE = 1.0

/** clock：毫秒时钟（测试可注入），用来推算两次 tick 之间应当播放到的位置 */
export function createSentenceController(port: PlayerPort, clock: () => number = Date.now): SentenceController {
  let cues: Cue[] = []
  let loopIdx = -1
  let looping = false
  let time = 0
  let pendingReset = false
  // 控制器自己发起 seek 后，播放器可能还会报几个旧时间的 tick；等到落点附近的 tick 再恢复循环逻辑
  let pendingSeek: number | null = null
  let staleTicks = 0
  // 上一个有效 tick 的播放位置与时钟读数（用户跳转检测的基准）；null = 没有基准，下一个 tick 不做检测
  let lastTick: { time: number; at: number } | null = null
  let state: ControllerState = {
    looping: false,
    rate: 1,
    playing: true,
    progress: { n: 0, total: 0 }
  }
  const listeners = new Set<() => void>()

  function commit(patch: Partial<ControllerState>): void {
    const next = { ...state, ...patch }
    if (
      next.looping === state.looping &&
      next.rate === state.rate &&
      next.playing === state.playing &&
      next.progress.n === state.progress.n &&
      next.progress.total === state.progress.total
    ) {
      return
    }
    state = next
    for (const fn of [...listeners]) fn()
  }

  function progress(): { n: number; total: number } {
    return sentenceProgress(cues, time)
  }

  function rateTo(r: number): void {
    // 先取消待定的换片重置：播放器可能在 setRate 里同步回报新倍速（本地 <video> 的 ratechange）
    pendingReset = false
    port.setRate(r)
    commit({ rate: r })
  }

  function step(dir: 1 | -1): void {
    const j = stepCue(cues, time, dir)
    if (j === null) return
    if (looping) loopIdx = j
    time = cues[j].start
    pendingSeek = time
    staleTicks = 0
    lastTick = null
    port.seek(time)
    commit({ progress: progress() })
  }

  return {
    getState: () => state,
    subscribe(fn) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    setCues(next) {
      cues = next
      loopIdx = -1
      pendingSeek = null
      lastTick = null
      commit({ progress: progress() })
    },
    onTick(t) {
      let stale = false
      if (pendingSeek !== null) {
        if (Math.abs(t.time - pendingSeek) <= 1.5) {
          pendingSeek = null
        } else {
          stale = true
          if (++staleTicks >= 3) pendingSeek = null
        }
      }
      if (!stale) time = t.time
      // 跳转检测用本 tick 之前的播放状态与倍速
      const wasPlaying = state.playing
      const lastRate = state.rate
      const patch: Partial<ControllerState> = {}
      if (t.rate !== undefined) {
        if (pendingReset) {
          pendingReset = false
          if (t.rate !== 1) port.setRate(1)
          patch.rate = 1
        } else {
          patch.rate = t.rate
        }
      }
      if (t.paused !== undefined) patch.playing = !t.paused
      if (stale) {
        commit(patch)
        return
      }
      const now = clock()
      let loopSeek: number | null = null
      if (looping) {
        // 用户自己拖了进度（偏离按倍速推算的位置太多）：循环改为跟随落点所在的句子
        if (lastTick) {
          const expected = lastTick.time + (wasPlaying ? ((now - lastTick.at) / 1000) * lastRate : 0)
          if (Math.abs(time - expected) > JUMP_TOLERANCE) loopIdx = anchorCue(cues, time)
        }
        const r = loopStep(cues, loopIdx, time)
        loopIdx = r.loopIdx
        loopSeek = r.seekTo
      }
      // 循环回跳后的落点 tick 不做跳转检测
      lastTick = loopSeek === null ? { time, at: now } : null
      if (loopSeek !== null) port.seek(loopSeek)
      patch.progress = progress()
      commit(patch)
    },
    toggleLoop() {
      looping = !looping
      loopIdx = looping ? anchorCue(cues, time) : -1
      lastTick = null
      commit({ looping })
    },
    prev: () => step(-1),
    next: () => step(1),
    seekTo(t) {
      if (looping) loopIdx = anchorCue(cues, t)
      time = t
      pendingSeek = t
      staleTicks = 0
      lastTick = null
      port.seek(t)
      commit({ progress: progress() })
    },
    togglePlay() {
      port.togglePlay()
      commit({ playing: !state.playing })
    },
    setRate: rateTo,
    toggleSlow() {
      rateTo(toggleSlow(state.rate))
    },
    newVideo() {
      looping = false
      loopIdx = -1
      pendingReset = true
      pendingSeek = null
      lastTick = null
      time = 0
      commit({ looping: false, progress: progress() })
    }
  }
}
