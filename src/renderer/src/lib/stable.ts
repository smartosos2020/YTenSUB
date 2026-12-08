import { useRef } from 'react'

export function setsEqual<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  if (a === b) return true
  if (a.size !== b.size) return false
  for (const v of a) if (!b.has(v)) return false
  return true
}

export function mapsEqual<K, V>(a: ReadonlyMap<K, V>, b: ReadonlyMap<K, V>): boolean {
  if (a === b) return true
  if (a.size !== b.size) return false
  for (const [k, v] of a) {
    if (b.get(k) !== v || (v === undefined && !b.has(k))) return false
  }
  return true
}

/**
 * 内容相同则沿用上一次的引用。
 * VOCAB_CHANGED 广播每次都会重新拉整张生词表，派生出的 Set/Map 内容常常没变
 * （如复习未跨过掌握线），沿用旧引用可避免下游 memo（字幕行等）全部失效。
 */
export function useStableByContent<T>(value: T, equal: (a: T, b: T) => boolean): T {
  const ref = useRef(value)
  if (ref.current !== value && !equal(ref.current, value)) ref.current = value
  return ref.current
}
