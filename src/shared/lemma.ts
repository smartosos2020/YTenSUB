/**
 * 词形还原（词元化）规则：running→run、ran→run、geese→goose、better→good。
 * 桌面端与手机端共用的唯一实现：生词按词元落库并经配对同步互通，两端必须对同一个词
 * 得到同一个词元，否则同一个词会在两端存成两条、高亮也对不上。
 *
 * 这里只放与平台无关的纯规则；词形库（wink-lemmatizer，约 3MB）由调用方注入：
 * 桌面 renderer（src/renderer/src/lemma.ts）异步懒加载 + 缓存 + React 订阅，
 * 手机端（mobile/src/lib/lemma.ts）静态 import + 失败日志出口。
 */

/** wink-lemmatizer 的最小接口 */
export interface Lemmatizer {
  verb(word: string): string
  noun(word: string): string
  adjective(word: string): string
}

/** 去掉单词首尾标点，保留字母/数字/撇号（点词取词、词典命中与词元化前的统一清洗） */
export function cleanWord(w: string): string {
  return w.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '')
}

/** 词元化前的归一：去首尾空白并小写（词形库未就绪/出错时的兜底结果也是它） */
export function normalizeWord(word: string): string {
  return word.trim().toLowerCase()
}

/**
 * 用给定词形库做词元化。还原顺序：动词 → 名词 → 形容词，都不变则原样返回（小写）。
 * 顺序保证一致性：保存与高亮走同一函数，歧义词（如 leaves）两侧结果相同即可关联。
 * 任何输入都不抛异常：词元化只是高亮/归并辅助，词形库出错时按归一后的原词返回，
 * 并回调 onError（调用方自行决定记日志/去重）。
 */
export function lemmatizeWith(
  impl: Lemmatizer,
  word: string,
  onError?: (word: string, err: unknown) => void
): string {
  const w = normalizeWord(word)
  if (!w) return w
  try {
    const v = impl.verb(w)
    if (v !== w) return v
    const n = impl.noun(w)
    if (n !== w) return n
    return impl.adjective(w)
  } catch (err) {
    onError?.(w, err)
    return w
  }
}
