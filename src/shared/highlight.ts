export interface HighlightPart {
  text: string
  hit: boolean
}

/**
 * 把句子按单词切成片段，命中的标 hit（不区分大小写、按词边界）。
 * same：可选的同词判断（例如按词元比较）；原样找不到时，按单词逐个用它再找一遍，
 * 这样收的是 run、句子里是 running 也能高亮。
 */
export function highlightParts(sentence: string, word: string, same?: (token: string) => boolean): HighlightPart[] {
  if (!sentence) return []
  const w = word.trim()
  if (!w) return [{ text: sentence, hit: false }]
  const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const exact = split(sentence, new RegExp(`(?<![A-Za-z0-9'])${escaped}(?![A-Za-z0-9'])`, 'gi'))
  if (!same || exact.some((p) => p.hit)) return exact
  const parts: HighlightPart[] = []
  let last = 0
  for (const m of sentence.matchAll(/[A-Za-z][A-Za-z']*/g)) {
    if (!same(m[0])) continue
    const i = m.index ?? 0
    if (i > last) parts.push({ text: sentence.slice(last, i), hit: false })
    parts.push({ text: m[0], hit: true })
    last = i + m[0].length
  }
  if (last < sentence.length) parts.push({ text: sentence.slice(last), hit: false })
  return parts
}

function split(sentence: string, re: RegExp): HighlightPart[] {
  const parts: HighlightPart[] = []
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
