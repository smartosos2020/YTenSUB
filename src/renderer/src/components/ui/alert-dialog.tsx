import * as React from 'react'
import { AlertDialog as AlertDialogPrimitive } from 'radix-ui'
import { cn } from '@renderer/lib/utils'
import { buttonVariants } from '@renderer/components/ui/button'

function AlertDialog(props: React.ComponentProps<typeof AlertDialogPrimitive.Root>) {
  return <AlertDialogPrimitive.Root data-slot="alert-dialog" {...props} />
}

function AlertDialogContent({ className, ...props }: React.ComponentProps<typeof AlertDialogPrimitive.Content>) {
  return (
    <AlertDialogPrimitive.Portal>
      <AlertDialogPrimitive.Overlay
        data-slot="alert-dialog-overlay"
        className="fixed inset-0 z-50 bg-black/50 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0"
      />
      <AlertDialogPrimitive.Content
        data-slot="alert-dialog-content"
        className={cn(
          'ui-v2 fixed top-1/2 left-1/2 z-50 grid w-[calc(100%-48px)] max-w-sm -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg border border-line bg-elev p-5 text-fg shadow-[0_16px_48px_rgba(0,0,0,0.35)] duration-200 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
          className
        )}
        {...props}
      />
    </AlertDialogPrimitive.Portal>
  )
}

/**
 * 确认对话框（删除、覆盖等危险操作）。danger=true 时确认按钮为红色。
 * 点确认关闭并调用 onConfirm；取消、Esc 都只关闭。
 */
function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = '取消',
  danger = false,
  onConfirm
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: React.ReactNode
  confirmLabel: string
  cancelLabel?: string
  danger?: boolean
  onConfirm: () => void
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <div className="flex flex-col gap-1.5">
          <AlertDialogPrimitive.Title data-slot="alert-dialog-title" className="text-[15px] font-semibold text-fg">
            {title}
          </AlertDialogPrimitive.Title>
          <AlertDialogPrimitive.Description
            data-slot="alert-dialog-description"
            className={description ? 'text-[13px] leading-relaxed text-fg-2' : 'sr-only'}
          >
            {description ?? title}
          </AlertDialogPrimitive.Description>
        </div>
        <div className="flex justify-end gap-2">
          <AlertDialogPrimitive.Cancel
            data-slot="alert-dialog-cancel"
            className={buttonVariants({ variant: 'ghost', size: 'sm' })}
          >
            {cancelLabel}
          </AlertDialogPrimitive.Cancel>
          <AlertDialogPrimitive.Action
            data-slot="alert-dialog-action"
            className={buttonVariants({ variant: danger ? 'destructive' : 'default', size: 'sm' })}
            onClick={() => onConfirm()}
          >
            {confirmLabel}
          </AlertDialogPrimitive.Action>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export { AlertDialog, AlertDialogContent, ConfirmDialog }
