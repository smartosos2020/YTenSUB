import { describe, expect, it } from 'vitest'
import { lemmatize } from '../src/lib/lemma'

// 还原规则在根仓库 tests/lemma.test.ts 测（共享 src/shared/lemma.ts）；
// 这里只验证手机端（静态 import 词形库）的接线，以及异常输入不抛错。
// toKnownLemmas / findSavedByLemma 是桌面 renderer 专属导出，手机端没有。
describe('lemmatize 词形还原', () => {
  it('同一单词任意形态得到同一词元（高亮/收藏一致性）', () => {
    const forms = ['run', 'runs', 'ran', 'running']
    const lemmas = new Set(forms.map(lemmatize))
    expect(lemmas.size).toBe(1)
  })

  it('任意异常输入不抛异常', () => {
    for (const w of ['', '   ', '123', '!!!', '👍', 'résumé', 'a'.repeat(1000)]) {
      expect(() => lemmatize(w)).not.toThrow()
      expect(typeof lemmatize(w)).toBe('string')
    }
  })
})
