import { useEffect, useState } from 'react'
import { api, VOCAB_CHANGED_EVENT } from '../api'
import { countDue } from '../../../shared/review'

const RECOUNT_INTERVAL_MS = 60_000

/** 到期待复习的生词数：挂载时读一次，生词变化事件和每分钟（跨过到期时间）重算 */
export function useDueCount(): number {
  const [count, setCount] = useState(0)
  useEffect(() => {
    let alive = true
    const recount = (): void => {
      void api
        .vocabList()
        .then((list) => {
          if (alive) setCount(countDue(list, Date.now()))
        })
        .catch(() => {})
    }
    recount()
    window.addEventListener(VOCAB_CHANGED_EVENT, recount)
    const timer = window.setInterval(recount, RECOUNT_INTERVAL_MS)
    return () => {
      alive = false
      window.removeEventListener(VOCAB_CHANGED_EVENT, recount)
      window.clearInterval(timer)
    }
  }, [])
  return count
}
