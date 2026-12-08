/** 点词查词面板的会话状态与纯函数（便于在 node 下测试） */
export interface LookupSession {
  word: string
  /** 字幕句下标；-1 = 没有对应字幕句 */
  cueIdx: number
  /** 句子起点（秒）；没有字幕句时为点词时的进度 */
  time: number
  sentence: string
  /** 打开面板之前视频是否在播放（关闭时据此决定是否恢复） */
  wasPlaying: boolean
  /** 面板里点过“重听这句”（已经在播放，关闭时不再恢复） */
  replayed: boolean
}

export function openLookup(
  prev: LookupSession | null,
  word: string,
  cue: { idx: number; start: number; text: string } | null,
  now: { time: number; paused: boolean }
): LookupSession {
  return {
    word,
    cueIdx: cue ? cue.idx : -1,
    time: cue ? cue.start : now.time,
    sentence: cue ? cue.text : '',
    // 面板开着再查词时视频已被我们暂停，沿用最初的状态
    wasPlaying: prev ? prev.wasPlaying : !now.paused,
    replayed: false
  }
}

export function shouldResume(s: LookupSession): boolean {
  return s.wasPlaying && !s.replayed
}

export function markReplayed(s: LookupSession): LookupSession {
  return { ...s, replayed: true }
}

/** 把句子按单词切成片段，命中的标 hit（不区分大小写、按词边界） */
export function highlightParts(sentence: string, word: string): { text: string; hit: boolean }[] {
  if (!sentence) return []
  const w = word.trim()
  if (!w) return [{ text: sentence, hit: false }]
  const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(?<![A-Za-z0-9'])${escaped}(?![A-Za-z0-9'])`, 'gi')
  const parts: { text: string; hit: boolean }[] = []
  let last = 0
  for (const m of sentence.matchAll(re)) {
    const i = m.index ?? 0
    if (i > last) parts.push({ text: sentence.slice(last, i), hit: false })
    parts.push({ text: m[0], hit: true })
    last = i + m[0].length
  }
  if (last < sentence.length) parts.push({ text: sentence.slice(last), hit: false })
  return parts
}
