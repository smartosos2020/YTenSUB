export type WordTier = 'CET6' | '雅思'

/** 词频排名分档：无 / ≤3000 不显示，≤6000 CET6，其余 雅思 */
export function wordTierFromRank(rank: number | null | undefined): WordTier | null {
  if (rank == null) return null
  if (rank <= 3000) return null
  if (rank <= 6000) return 'CET6'
  return '雅思'
}

const POS_NORMAL: Record<string, string> = {
  n: 'n.',
  v: 'v.',
  vt: 'v.',
  vi: 'v.',
  a: 'adj.',
  adj: 'adj.',
  adv: 'adv.',
  prep: 'prep.',
  conj: 'conj.',
  pron: 'pron.',
  int: 'int.',
  interj: 'int.',
  num: 'num.',
}

/** 从释义里解析词性缩写（去重、保持出现顺序） */
export function partsOfSpeech(translation: string): string[] {
  const out: string[] = []
  const re = /(?:^|[;\s])(n|v|vt|vi|a|adj|adv|prep|conj|pron|int|interj|num)\./g
  for (const m of translation.matchAll(re)) {
    const tag = POS_NORMAL[m[1]]
    if (!out.includes(tag)) out.push(tag)
  }
  return out
}

/** 单词按词元数词次；短语（含空白）数包含它的句子条数 */
export function countOccurrences(
  cues: readonly { text: string }[],
  word: string,
  lemmaOf: (w: string) => string
): number {
  const target = word.trim().toLowerCase()
  if (!target) return 0
  if (/\s/.test(target)) {
    return cues.filter((c) => c.text.toLowerCase().includes(target)).length
  }
  const targetLemma = lemmaOf(target)
  let n = 0
  for (const cue of cues) {
    for (const token of cue.text.split(/[^A-Za-z'-]+/)) {
      if (token && lemmaOf(token.toLowerCase()) === targetLemma) n++
    }
  }
  return n
}
