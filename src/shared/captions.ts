/**
 * 字幕解析与时间轴工具（纯函数）：YouTube timedtext（json3 / srv XML）、本地 SRT/VTT/ASS、
 * 当前句定位、双语 SRT 导出。桌面端与手机端共用的唯一实现（手机端直接 import 本文件）。
 */
export interface Cue {
  start: number
  dur: number
  text: string
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/** 解析 YouTube timedtext json3 格式为字幕数组 */
export function parseJson3Captions(data: unknown): Cue[] {
  const events = (data as { events?: unknown[] })?.events
  if (!Array.isArray(events)) return []
  const cues: Cue[] = []
  for (const raw of events) {
    const e = raw as {
      tStartMs?: number
      dDurationMs?: number
      segs?: { utf8?: string }[]
    }
    if (!e.segs) continue
    const text = e.segs
      .map((s) => s.utf8 ?? '')
      .join('')
      .replace(/\n/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (!text) continue
    cues.push({
      start: (e.tStartMs ?? 0) / 1000,
      dur: (e.dDurationMs ?? 0) / 1000,
      text
    })
  }
  return cues
}

/** 解析 srv1/srv2 XML 字幕（<p t="毫秒" d="毫秒">文本</p>，内部 <s> 等标签剥掉） */
export function parseSrvXml(xml: string): Cue[] {
  const cues: Cue[] = []
  const reP = /<p\b([^>]*)>([\s\S]*?)<\/p>/g
  let m: RegExpExecArray | null
  while ((m = reP.exec(xml))) {
    const attrs = m[1]
    const t = /\bt="(\d+)"/.exec(attrs)
    if (!t) continue
    const d = /\bd="(\d+)"/.exec(attrs)
    const text = decodeXmlEntities(m[2].replace(/<[^>]+>/g, ''))
      .replace(/\n/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (!text) continue
    cues.push({ start: Number(t[1]) / 1000, dur: Number(d?.[1] ?? 0) / 1000, text })
  }
  return cues
}

/** 根据内容自动判别 json3 / XML 并解析 */
export function parseCaptionText(text: string | null | undefined): Cue[] {
  if (!text) return []
  const trimmed = text.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('{')) {
    try {
      return parseJson3Captions(JSON.parse(trimmed))
    } catch {
      return []
    }
  }
  if (trimmed.startsWith('<')) return parseSrvXml(trimmed)
  return []
}

function parseClock(value: string): number | null {
  const normalized = value.trim().replace(',', '.')
  const parts = normalized.split(':')
  if (parts.length < 2 || parts.length > 3) return null
  const seconds = Number(parts.pop())
  const minutes = Number(parts.pop())
  const hours = parts.length ? Number(parts.pop()) : 0
  if (![hours, minutes, seconds].every(Number.isFinite)) return null
  return hours * 3600 + minutes * 60 + seconds
}

function cleanExternalText(value: string): string {
  return decodeXmlEntities(
    value
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/\\[Nn]/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim()
}

/** 解析常见 SRT / WebVTT 字幕。 */
export function parseSrtOrVtt(text: string): Cue[] {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const blocks = normalized.split(/\n{2,}/)
  const cues: Cue[] = []
  for (const block of blocks) {
    const lines = block.split('\n').map((line) => line.trimEnd())
    const timingIndex = lines.findIndex((line) => line.includes('-->'))
    if (timingIndex < 0 || /^NOTE\b/i.test(lines[0] ?? '')) continue
    const match = /^\s*([^\s]+)\s*-->\s*([^\s]+)/.exec(lines[timingIndex])
    if (!match) continue
    const start = parseClock(match[1])
    const end = parseClock(match[2])
    if (start === null || end === null || end < start) continue
    const cueText = cleanExternalText(lines.slice(timingIndex + 1).join(' '))
    if (!cueText) continue
    cues.push({ start, dur: Math.max(0, end - start), text: cueText })
  }
  return cues.sort((a, b) => a.start - b.start)
}

/** 解析 ASS/SSA 的 Dialogue 行；样式标记会被剥除，只保留学习所需文本。 */
export function parseAss(text: string): Cue[] {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  let inEvents = false
  let format: string[] = []
  const cues: Cue[] = []
  for (const raw of lines) {
    const line = raw.trim()
    if (/^\[Events\]$/i.test(line)) {
      inEvents = true
      continue
    }
    if (/^\[/.test(line) && !/^\[Events\]$/i.test(line)) {
      inEvents = false
      continue
    }
    if (!inEvents) continue
    if (/^Format\s*:/i.test(line)) {
      format = line
        .replace(/^Format\s*:/i, '')
        .split(',')
        .map((part) => part.trim().toLowerCase())
      continue
    }
    if (!/^Dialogue\s*:/i.test(line)) continue
    const body = line.replace(/^Dialogue\s*:/i, '').trim()
    const expected = Math.max(1, format.length)
    const parts = body.split(',')
    if (parts.length < expected) continue
    const fixed = parts.slice(0, expected - 1)
    fixed.push(parts.slice(expected - 1).join(','))
    const startIndex = format.indexOf('start')
    const endIndex = format.indexOf('end')
    const textIndex = format.indexOf('text')
    if (startIndex < 0 || endIndex < 0 || textIndex < 0) continue
    const start = parseClock(fixed[startIndex])
    const end = parseClock(fixed[endIndex])
    if (start === null || end === null || end < start) continue
    const cueText = cleanExternalText(fixed[textIndex])
    if (!cueText) continue
    cues.push({ start, dur: Math.max(0, end - start), text: cueText })
  }
  return cues.sort((a, b) => a.start - b.start)
}

/** 根据内容自动判别并解析本地/在线下载的 SRT、VTT、ASS/SSA 字幕。 */
export function parseExternalSubtitle(text: string | null | undefined): Cue[] {
  if (!text?.trim()) return []
  const trimmed = text.trimStart()
  if (/\[Script Info\]|\[Events\]/i.test(trimmed)) return parseAss(text)
  return parseSrtOrVtt(text)
}

/** 找到当前播放时间对应的字幕下标，没有则返回 -1 */
export function findActiveCueIndex(cues: Cue[], time: number): number {
  // 字幕按 start 升序；取最后一个 start <= time 且未明显过期的 cue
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
  if (ans === -1) return -1
  const cue = cues[ans]
  // 允许 0.5s 的尾部宽限，避免两句之间闪烁
  return time <= cue.start + Math.max(cue.dur, 0) + 0.5 ? ans : -1
}

function srtTime(sec: number): string {
  const ms = Math.max(0, Math.round(sec * 1000))
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  return (
    `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:` +
    `${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`
  )
}

/** 导出双语 SRT：英文行 + （可选的）中文行；时长缺失按 0.4s 计 */
export function toBilingualSrt(cues: Cue[], zhLines: (string | null)[] | null): string {
  return (
    cues
      .map((c, i) => {
        const lines = [
          String(i + 1),
          `${srtTime(c.start)} --> ${srtTime(c.start + Math.max(c.dur, 0.4))}`,
          c.text
        ]
        const zh = zhLines?.[i]
        if (zh) lines.push(zh)
        return lines.join('\n')
      })
      .join('\n\n') + '\n'
  )
}

/** 时长缺失的 cue 参与对齐时按 0.4s 计，避免零长区间永远不相交 */
const ALIGN_MIN_DUR = 0.4
/** 中文行与任何英文行都不重叠时，最多挂到间隔这么多秒以内的最近英文行（两轨独立打轴的小偏差） */
const ALIGN_NEAR_GAP = 1.5

interface AlignSpan {
  s: number
  e: number
  /** 在原数组中的下标 */
  i: number
}

interface AlignIndex {
  /** 按 start 升序 */
  spans: AlignSpan[]
  starts: number[]
  /** 最长区间长度：用来界定可能与某区间重叠的候选窗口 */
  maxLen: number
}

function alignIndex(cues: Cue[]): AlignIndex {
  const spans = cues
    .map((c, i) => ({ s: c.start, e: c.start + Math.max(c.dur, ALIGN_MIN_DUR), i }))
    .sort((a, b) => a.s - b.s || a.i - b.i)
  let maxLen = 0
  for (const x of spans) maxLen = Math.max(maxLen, x.e - x.s)
  return { spans, starts: spans.map((x) => x.s), maxLen }
}

/** 第一个 start >= t 的下标 */
function lowerBound(starts: number[], t: number): number {
  let lo = 0
  let hi = starts.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (starts[mid] < t) lo = mid + 1
    else hi = mid
  }
  return lo
}

/**
 * 在 idx 中找与 [s, e) 重合度最高的一条（交并比，并列取更早的）；都不重叠时，
 * 取间隔不超过 maxGap 的最近一条，否则 null。
 * 用交并比而不是重叠长度：滚动字幕里前一行常常一直延续到后一行结束，后一行的中文
 * 与两行的重叠长度相同，只有交并比能认出时间轴完全一致的那一行。
 */
function bestOverlap(idx: AlignIndex, s: number, e: number, maxGap: number): AlignSpan | null {
  const from = lowerBound(idx.starts, s - idx.maxLen - maxGap)
  const to = lowerBound(idx.starts, e + maxGap)
  let best: AlignSpan | null = null
  // 重叠时为交并比 (0, 1]；不重叠时为负的间隔
  let bestScore = -Infinity
  for (let k = from; k < to; k++) {
    const x = idx.spans[k]
    const overlap = Math.min(x.e, e) - Math.max(x.s, s)
    const score = overlap > 0 ? overlap / (Math.max(x.e, e) - Math.min(x.s, s)) : overlap
    if (score > bestScore) {
      best = x
      bestScore = score
    }
  }
  if (!best) return null
  if (bestScore > 0) return best
  return maxGap > 0 && bestScore >= -maxGap ? best : null
}

/**
 * 把中文字幕按时间轴对齐到英文字幕，结果与 enCues 等长，没有对应中文为 null。桌面端与手机端共用。
 * ① 每条中文只挂到与它时间重合度（交并比）最高的那一行英文（都不重叠时挂到 1.5s 内最近的一行），
 *    一行英文挂了多条中文就按时间顺序空格拼接——YouTube 自动字幕相邻行时长互相重叠，
 *    按重合度分配才能一一对应，不会把下一句的中文重复挂到上一行；
 * ② 一句中文横跨多行英文时，没分到中文的那几行借用与它重合度最高的中文，避免空行。
 * 时长缺失的 cue 按 0.4s 计。
 */
export function alignCuesToEn(enCues: Cue[], zhCues: Cue[]): (string | null)[] {
  if (enCues.length === 0) return []
  if (zhCues.length === 0) return enCues.map(() => null)
  const en = alignIndex(enCues)
  const zh = alignIndex(zhCues)
  const assigned: string[][] = enCues.map(() => [])
  for (const z of zh.spans) {
    const hit = bestOverlap(en, z.s, z.e, ALIGN_NEAR_GAP)
    if (hit) assigned[hit.i].push(zhCues[z.i].text)
  }
  return enCues.map((c, i) => {
    if (assigned[i].length) return assigned[i].join(' ')
    const hit = bestOverlap(zh, c.start, c.start + Math.max(c.dur, ALIGN_MIN_DUR), 0)
    return hit ? zhCues[hit.i].text : null
  })
}
