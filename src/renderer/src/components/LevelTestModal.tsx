import { useState, type JSX } from 'react'
import { CefrLevel } from '../../../shared/types'
import { LEVEL_TEST_WORDS, LevelAnswer, estimateLevelFromAnswers } from '../../../shared/level-test'
import { LEVEL_COLORS } from '../../../shared/design-tokens'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog'
import { Button } from './ui/button'
import { Progress } from './ui/progress'

interface Props {
  /** 应用到精选推荐（写 settings.curatedLevel，调用方决定是否上云） */
  onApply: (level: CefrLevel) => void
  onClose: () => void
}

/**
 * 词汇量定级向导（⑩）：24 个词逐词标记"认识/不认识"，估出 CEFR 等级。
 * 粗粒度定位"推荐起点"而非测评（估级规则见 shared/level-test.ts）。
 * 关闭（×、遮罩、Esc）即丢弃进度：调用方卸载本组件。
 */
export default function LevelTestModal({ onApply, onClose }: Props): JSX.Element {
  const [idx, setIdx] = useState(0)
  const [answers, setAnswers] = useState<LevelAnswer[]>([])
  const total = LEVEL_TEST_WORDS.length
  const done = idx >= total
  // 答满 24 题必然出结果（不足一半才返回 null，这里不会发生）；保留 null 守卫对齐类型
  const result = done ? estimateLevelFromAnswers(answers) : null

  const answer = (known: boolean): void => {
    setAnswers((a) => [...a, { w: LEVEL_TEST_WORDS[idx].w, known }])
    setIdx((i) => i + 1)
  }

  const restart = (): void => {
    setIdx(0)
    setAnswers([])
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[400px] gap-5">
        <div className="flex flex-col gap-1.5 pr-8">
          <DialogTitle>英语水平测试</DialogTitle>
          <DialogDescription>24 个词估出你的 CEFR 等级，用于精选推荐</DialogDescription>
        </div>
        {!done ? (
          <>
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-xs text-fg-2">
                <span>认识这个词吗？</span>
                <span className="tabular-nums">
                  {idx + 1}/{total}
                </span>
              </div>
              <Progress value={(idx / total) * 100} aria-label="答题进度" />
            </div>
            <div className="flex h-24 items-center justify-center rounded-md bg-hover text-[32px] font-semibold tracking-tight text-fg">
              {LEVEL_TEST_WORDS[idx].w}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button onClick={() => answer(true)}>认识</Button>
              <Button variant="secondary" onClick={() => answer(false)}>
                不认识
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-col items-center gap-2 rounded-md bg-hover px-4 py-6 text-center">
              {result ? (
                <span className="text-[17px] font-semibold text-fg">
                  你的水平约为{' '}
                  <span className="text-[22px]" style={{ color: LEVEL_COLORS[result] }}>
                    {result}
                  </span>
                </span>
              ) : (
                <span className="text-[17px] font-semibold text-fg">答题太少，无法估计</span>
              )}
              <span className="text-xs text-fg-2">等级用于精选推荐的难度贴合，之后可随时重测</span>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={restart}>
                重新测
              </Button>
              {result && <Button onClick={() => onApply(result)}>应用到精选推荐</Button>}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
