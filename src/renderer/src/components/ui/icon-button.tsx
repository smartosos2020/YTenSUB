import type { ButtonHTMLAttributes, JSX } from 'react'
import { cn } from '@renderer/lib/utils'
import { Tip } from '@renderer/components/ui/tip'

/** 图标按钮：悬停只叠底色，不改图标颜色 */
export const ICON_BUTTON =
  'inline-flex size-7 shrink-0 items-center justify-center rounded-[8px] text-fg-2 outline-none transition-colors duration-150 [-webkit-app-region:no-drag] hover:bg-hover active:bg-hover-2 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4 [&_svg]:shrink-0'
/** 开关开启态：只加底色，图标颜色不变 */
export const ICON_BUTTON_ON = 'bg-hover-2 hover:bg-hover-2'

/** 带 Tooltip（可选快捷键）的图标按钮；传 active 时是开关（aria-pressed） */
export function IconButton({
  label,
  shortcut,
  active,
  className,
  type = 'button',
  ...props
}: { label: string; shortcut?: string; active?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>): JSX.Element {
  return (
    <Tip label={label} shortcut={shortcut}>
      <button
        type={type}
        aria-label={label}
        aria-pressed={active}
        className={cn(ICON_BUTTON, active && ICON_BUTTON_ON, className)}
        {...props}
      />
    </Tip>
  )
}
