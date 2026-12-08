import type { VocabItem } from '../../../shared/types'

/** 本片生词：只留同一个视频收的词，按出现时间升序 */
export function videoVocab(list: readonly VocabItem[], videoId: string | null): VocabItem[] {
  if (!videoId) return []
  return list.filter((v) => v.videoId === videoId).sort((a, b) => a.timestamp - b.timestamp)
}
