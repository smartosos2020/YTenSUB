import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** 合并类名：clsx 处理条件类，tailwind-merge 去掉相互冲突的 Tailwind 工具类（后者优先） */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}
