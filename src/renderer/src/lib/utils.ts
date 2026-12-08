import type { MouseEvent } from 'react'
import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** 合并类名：clsx 处理条件类，tailwind-merge 去掉相互冲突的 Tailwind 工具类（后者优先） */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

/** 观看页 / 本地页的控件：鼠标按下不抢焦点，点完后 Space / 方向键等播控快捷键仍然生效（键盘 Tab 聚焦不受影响） */
export const keepFocus = (e: MouseEvent): void => e.preventDefault()
