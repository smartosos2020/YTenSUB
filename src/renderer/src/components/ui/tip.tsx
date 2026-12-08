import type { JSX, ReactElement } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip'

/** 给按钮加 Tooltip（默认朝下，标题栏在窗口顶端）；有快捷键时在文案后跟一个小块 */
export function Tip({
  label,
  shortcut,
  side = 'bottom',
  children
}: {
  label: string
  shortcut?: string
  side?: 'top' | 'bottom' | 'left' | 'right'
  children: ReactElement
}): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} sideOffset={4}>
        {label}
        {shortcut && (
          <kbd className="ml-1.5 rounded-xs border border-line px-1 font-sans text-[10px] text-fg-3">
            {shortcut}
          </kbd>
        )}
      </TooltipContent>
    </Tooltip>
  )
}
