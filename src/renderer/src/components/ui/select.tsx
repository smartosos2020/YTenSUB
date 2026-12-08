import type { JSX } from 'react'
import { Select as SelectPrimitive } from 'radix-ui'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '@renderer/lib/utils'

/** 下拉单选：触发器与输入框同高同底色，选项面板跟随触发器宽度 */
export function Select<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  className
}: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: string }[]
  ariaLabel: string
  className?: string
}): JSX.Element {
  return (
    <SelectPrimitive.Root value={value} onValueChange={(v) => onChange(v as T)}>
      <SelectPrimitive.Trigger
        data-slot="select-trigger"
        aria-label={ariaLabel}
        className={cn(
          'ui-v2 flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-sm border border-line-2 bg-hover px-2.5 text-left text-[13px] text-fg outline-none transition-colors duration-150 hover:bg-hover-2 focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-ring/30 data-[state=open]:border-brand',
          className
        )}
      >
        <span className="min-w-0 flex-1 truncate">
          <SelectPrimitive.Value />
        </span>
        <SelectPrimitive.Icon asChild>
          <ChevronDown className="size-3.5 shrink-0 text-fg-3" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          data-slot="select-content"
          position="popper"
          sideOffset={4}
          className="ui-v2 z-50 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) overflow-hidden rounded-md border border-line-2 bg-elev p-1 text-fg shadow-[0_8px_24px_rgba(0,0,0,0.28)]"
        >
          <SelectPrimitive.Viewport>
            {options.map((o) => (
              <SelectPrimitive.Item
                key={o.value}
                value={o.value}
                data-slot="select-item"
                className="relative flex h-8 cursor-default items-center rounded-xs pr-3 pl-7 text-[13px] text-fg outline-none select-none data-[highlighted]:bg-hover-2"
              >
                <SelectPrimitive.ItemIndicator className="absolute left-2 inline-flex">
                  <Check className="size-3.5 text-brand" />
                </SelectPrimitive.ItemIndicator>
                <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}
