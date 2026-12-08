/** Pure merge rules shared by the desktop sync server and Android client. */
export interface SyncVocabItem {
  id: string
  text: string
  addedAt: number
  reviewLevel?: number
  reviewDue?: number
}

export interface SyncShadowingItem {
  videoId: string
  generatedAt: number
}

/**
 * Deletion marker for a vocabulary word. A word whose addedAt is not newer than
 * deletedAt stays deleted on every device; adding the word again later wins.
 */
export interface VocabTombstone {
  /** Normalized word, see vocabKey(). */
  key: string
  deletedAt: number
}

/** Upper bound on stored tombstones; the oldest markers are dropped first. */
export const MAX_VOCAB_TOMBSTONES = 5000

export function vocabKey(text: string): string {
  return text.trim().toLowerCase()
}

/** Deduplicate by normalized word, keeping newer fields and the highest review level. */
export function mergeVocab<T extends SyncVocabItem>(local: T[], incoming: T[]): T[] {
  const byText = new Map<string, T>()
  for (const value of [...local, ...incoming]) {
    const key = vocabKey(value.text)
    const current = byText.get(key)
    if (!current) {
      byText.set(key, value)
      continue
    }
    const newer = value.addedAt > current.addedAt ? value : current
    const older = newer === value ? current : value
    const level = Math.max(newer.reviewLevel ?? 0, older.reviewLevel ?? 0)
    byText.set(key, {
      ...newer,
      reviewLevel: level,
      reviewDue: level === (newer.reviewLevel ?? 0) ? newer.reviewDue : older.reviewDue
    })
  }
  return [...byText.values()]
}

/** Keep only well-formed markers; untrusted peers may send anything. */
export function normalizeTombstones(value: unknown): VocabTombstone[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (t): t is VocabTombstone =>
      !!t &&
      typeof t === 'object' &&
      typeof (t as VocabTombstone).key === 'string' &&
      (t as VocabTombstone).key.length > 0 &&
      (t as VocabTombstone).key.length <= 200 &&
      typeof (t as VocabTombstone).deletedAt === 'number' &&
      Number.isFinite((t as VocabTombstone).deletedAt)
  )
}

/** Union of two marker lists, newest deletedAt per word, capped at MAX_VOCAB_TOMBSTONES. */
export function mergeTombstones(a: VocabTombstone[], b: VocabTombstone[]): VocabTombstone[] {
  const byKey = new Map<string, number>()
  for (const t of [...a, ...b]) {
    const key = vocabKey(t.key)
    if (!key) continue
    byKey.set(key, Math.max(byKey.get(key) ?? 0, t.deletedAt))
  }
  return [...byKey.entries()]
    .map(([key, deletedAt]) => ({ key, deletedAt }))
    .sort((x, y) => y.deletedAt - x.deletedAt)
    .slice(0, MAX_VOCAB_TOMBSTONES)
}

/** Add or refresh the marker for a deleted word. */
export function addTombstone(list: VocabTombstone[], text: string, deletedAt: number): VocabTombstone[] {
  return mergeTombstones(list, [{ key: vocabKey(text), deletedAt }])
}

/** Drop words deleted after they were (last) added. */
export function applyTombstones<T extends SyncVocabItem>(items: T[], tombstones: VocabTombstone[]): T[] {
  if (tombstones.length === 0) return items
  const deleted = new Map(tombstones.map((t) => [vocabKey(t.key), t.deletedAt]))
  return items.filter((item) => {
    const deletedAt = deleted.get(vocabKey(item.text))
    return deletedAt === undefined || item.addedAt > deletedAt
  })
}

/** Full sync merge: union both sides, then remove words either side deleted. */
export function mergeVocabWithTombstones<T extends SyncVocabItem>(
  local: T[],
  incoming: T[],
  localTombstones: VocabTombstone[],
  incomingTombstones: VocabTombstone[]
): { vocab: T[]; tombstones: VocabTombstone[] } {
  const tombstones = mergeTombstones(localTombstones, incomingTombstones)
  return { vocab: applyTombstones(mergeVocab(local, incoming), tombstones), tombstones }
}

/** Deduplicate scripts by video ID, keeping the most recently generated script. */
export function mergeShadowing<T extends SyncShadowingItem>(local: T[], incoming: T[]): T[] {
  const byId = new Map<string, T>()
  for (const script of [...local, ...incoming]) {
    const current = byId.get(script.videoId)
    if (!current || script.generatedAt > current.generatedAt) byId.set(script.videoId, script)
  }
  return [...byId.values()]
}
