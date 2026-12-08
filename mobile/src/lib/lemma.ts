/**
 * 词形还原（词元化）：running→run、ran→run、geese→goose、better→good。
 * 规则（还原顺序、任何输入都不抛异常）直接复用桌面端 src/shared/lemma.ts，两端对同一个词
 * 得到同一个词元（生词按词元落库并经配对同步互通）。
 * 本文件只保留手机端专属：词形库静态 import（Metro 打进主包，无需桌面那样懒加载）
 * 与失败日志出口（App 启动时挂 BgPlayer.log，写进 logcat）。
 */
import lemmatizer from 'wink-lemmatizer'
import { lemmatizeWith } from '../../../src/shared/lemma'

// 词元化失败日志去重（同一词只报一次）
const lemmatizeErrorLogged = new Set<string>()
let lemmatizeErrorSink: ((msg: string) => void) | null = null

/** 注册词元化失败的日志出口（App 启动时挂 BgPlayer.log） */
export function setLemmatizeErrorSink(sink: (msg: string) => void): void {
  lemmatizeErrorSink = sink
}

function reportLemmaError(w: string): void {
  if (lemmatizeErrorLogged.has(w)) return
  lemmatizeErrorLogged.add(w)
  lemmatizeErrorSink?.(`lemmatize 失败: ${JSON.stringify(w)}`)
}

/** 词元化；词形库出错时按小写原词返回（只是高亮辅助，绝不让渲染崩溃） */
export function lemmatize(word: string): string {
  return lemmatizeWith(lemmatizer, word, reportLemmaError)
}
