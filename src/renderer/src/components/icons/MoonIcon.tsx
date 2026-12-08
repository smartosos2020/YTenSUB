import { strokeIcon } from './strokeIcon'

import type { JSX } from 'react'

/** 主题切换：夜晚（月亮） */
export default function MoonIcon(): JSX.Element {
  return strokeIcon(<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />)
}
