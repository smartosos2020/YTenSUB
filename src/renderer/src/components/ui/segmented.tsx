import type { JSX } from 'react'
import { ToggleGroup } from 'radix-ui'
import { Tip } from '@renderer/components/ui/tip'

/**
 * 分段选择（单选）。value 为 null 时没有选中项；再次点击已选项不会取消选择。
 * 鼠标按下不抢焦点：点完分段，播控快捷键仍然生效。
 */
export function Segmented<T extends string>({
  value,
  onChange,
  ariaLabel,
  disabled,
  options
}: {
  value: T | null
  onChange: (v: T) => void
  ariaLabel: string
  disabled?: boolean
  options: { value: T; label: string; tip?: string; shortcut?: string }[]
}): JSX.Element {
  return (
    <ToggleGroup.Root
      type="single"
      value={value ?? ''}
      onValueChange={(v) => {
        if (v) onChange(v as T)
      }}
      aria-label={ariaLabel}
      disabled={disabled}
      className="ui-v2 inline-flex shrink-0 items-center gap-0.5 rounded-[8px] bg-hover p-0.5"
    >
      {options.map((o) => {
        const item = (
          <ToggleGroup.Item
            key={o.value}
            value={o.value}
            onMouseDown={(e) => e.preventDefault()}
            className="h-6 rounded-[6px] px-2 text-xs text-fg-2 tabular-nums outline-none transition-colors duration-150 hover:text-fg focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40 data-[state=on]:bg-elev data-[state=on]:text-fg data-[state=on]:shadow-[0_1px_2px_rgba(0,0,0,0.2)]"
          >
            {o.label}
          </ToggleGroup.Item>
        )
        return o.tip ? (
          <Tip key={o.value} label={o.tip} shortcut={o.shortcut}>
            {item}
          </Tip>
        ) : (
          item
        )
      })}
    </ToggleGroup.Root>
  )
}
