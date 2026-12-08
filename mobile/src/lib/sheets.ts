/**
 * 打开着的底部面板登记表：返回键第一优先关闭最后打开的面板（设计 6.3 返回键第 1 步）。
 * 面板打开时登记自己的关闭函数，关闭（或卸载）时注销。纯模块状态，便于在 node 下测试。
 */
const stack: (() => void)[] = []

export function registerSheet(close: () => void): () => void {
  stack.push(close)
  return () => {
    const i = stack.lastIndexOf(close)
    if (i >= 0) stack.splice(i, 1)
  }
}

/** 关闭最后打开的面板；没有打开的面板时返回 false */
export function closeTopSheet(): boolean {
  const close = stack[stack.length - 1]
  if (!close) return false
  close()
  return true
}

export function openSheetCount(): number {
  return stack.length
}

/**
 * AppSheet 的 open 变化时对 BottomSheetModal 做什么。
 * 从未弹出过的面板不能调 dismiss：gorhom 会把它的状态卡在 DISMISSING（没挂载就没有收起回调来复位），
 * 之后的 present 全部被忽略，面板再也打不开。
 */
export function sheetAction(open: boolean, shown: boolean): 'present' | 'dismiss' | 'none' {
  if (open) return 'present'
  return shown ? 'dismiss' : 'none'
}
